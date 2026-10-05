import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Grid, Html, Line, Stars } from "@react-three/drei";
import { Brain as BrainIcon, Orbit as OrbitIcon, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import type { PlatformTenant } from "../lib/api";
import { useImmersiveRenderPolicy } from "../lib/immersive-performance";
import { createFiniteFrameDemand } from "../lib/finite-frame-demand";

type Mode = "planets" | "crystal";
type Orbit = { r: number; a0: number; speed: number; tilt: number; color: THREE.Color };
type PulseEvent = { seq: number; tenantId: string; status: number };
type Shared = {
  flash: Map<string, number>; coreFlash: { v: number };
  demand: ReturnType<typeof createFiniteFrameDemand>;
  time: number; delta: number; gestureDelta: number; generation: number;
  visible: boolean; skipThroughSeq: number; stopControls?: () => void;
};

type Props = {
  tenants: PlatformTenant[];
  activityRef: MutableRefObject<Map<string, number>>;
  countRef: MutableRefObject<Map<string, number>>;
  pulseBufRef?: MutableRefObject<PulseEvent[]>;
  pulse: number;
  live: boolean;
  onExit: () => void;
};

const CYAN = new THREE.Color("#54e6ff");
const INDIGO = new THREE.Color("#8b9bff");
const AMBER = new THREE.Color("#ffc24d");
const RED = new THREE.Color("#ff6a6a");

function packetColor(status: number, crystal: boolean): THREE.Color {
  if (status >= 500) return RED;
  if (status >= 400) return AMBER;
  return crystal ? CYAN : INDIGO;
}
const liftOf = (r: number) => r * 0.17 + 2.2;

// ---------------------------------------------------------------------------
// Shader das pontes Bifrost — energia fluindo do nucleo ate a ilha (GPU).
// ---------------------------------------------------------------------------
const BIFROST_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const BIFROST_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uBright;
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform vec3 uColC;
  varying vec2 vUv;
  void main() {
    float along = vUv.x;                 // 0 = nucleo, 1 = ilha
    // pulsos de energia correndo em direcao a ilha
    float flow = 0.5 + 0.5 * sin((along * 9.0 - uTime * 2.4) * 6.28318);
    flow = pow(flow, 1.6);
    // gradiente arco-iris (bifrost) deslizando
    vec3 col = mix(uColA, uColB, along);
    col = mix(col, uColC, 0.5 + 0.5 * sin(along * 5.0 - uTime * 1.1));
    float core = smoothstep(0.0, 0.12, along);     // desvanece no nucleo
    float a = (0.10 + flow * 0.55) * uBright * core;
    gl_FragColor = vec4(col * (0.7 + flow * 0.7), a);
  }
`;

function bifrostColors(crystal: boolean) {
  return crystal
    ? { a: new THREE.Color("#27f0d0"), b: new THREE.Color("#3fa9ff"), c: new THREE.Color("#9b7dff") }
    : { a: new THREE.Color("#5b6ee0"), b: new THREE.Color("#b06cff"), c: new THREE.Color("#4fd6ff") };
}

// ---------------------------------------------------------------------------
// Controles de voo em primeira pessoa.
// ---------------------------------------------------------------------------
export function FlyControls({ onExit, shared }: { onExit: () => void; shared: Shared }) {
  const { camera, gl, invalidate } = useThree();
  const keys = useRef<Record<string, boolean>>({});
  const drag = useRef({ on: false, x: 0, y: 0, pointerId: -1 });
  const euler = useRef(new THREE.Euler(0, 0, 0, "YXZ"));
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const vectors = useMemo(() => ({ fwd: new THREE.Vector3(), right: new THREE.Vector3(), move: new THREE.Vector3() }), []);
  useEffect(() => {
    camera.lookAt(0, 0, 0);
    euler.current.setFromQuaternion(camera.quaternion);
    const dom = gl.domElement;
    const movementKeys = new Set(["KeyW", "KeyS", "KeyD", "KeyA", "ArrowUp", "ArrowDown", "ArrowRight", "ArrowLeft", "Space", "KeyC"]);
    const updateGesture = () => shared.demand.setGesture([...movementKeys].some(code => keys.current[code]));
    const releasePointer = () => {
      const id = drag.current.pointerId;
      drag.current.on = false; drag.current.pointerId = -1;
      try { if (id >= 0 && dom.hasPointerCapture(id)) dom.releasePointerCapture(id); } catch { /* capture may already be lost */ }
    };
    const stop = () => { keys.current = {}; releasePointer(); shared.demand.setGesture(false); };
    shared.stopControls = stop;
    const kd = (e: KeyboardEvent) => {
      if (e.code === "Escape") return exitRef.current();
      if (!shared.visible || (!movementKeys.has(e.code) && !e.code.startsWith("Shift"))) return;
      if ((e.target as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable=true],button")) return;
      if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
      if (keys.current[e.code]) return;
      keys.current[e.code] = true;
      updateGesture();
      invalidate();
    };
    const ku = (e: KeyboardEvent) => {
      if (!keys.current[e.code]) return;
      keys.current[e.code] = false;
      updateGesture();
      invalidate();
    };
    const pd = (e: PointerEvent) => {
      if (!shared.visible) return;
      releasePointer();
      drag.current = { on: true, x: e.clientX, y: e.clientY, pointerId: e.pointerId };
      try { dom.setPointerCapture(e.pointerId); } catch { /* noop */ }
    };
    const pm = (e: PointerEvent) => {
      if (!shared.visible || !drag.current.on || e.pointerId !== drag.current.pointerId) return;
      const dx = e.clientX - drag.current.x;
      const dy = e.clientY - drag.current.y;
      drag.current.x = e.clientX; drag.current.y = e.clientY;
      euler.current.y -= dx * 0.0026;
      euler.current.x -= dy * 0.0026;
      const lim = Math.PI / 2 - 0.02;
      euler.current.x = Math.max(-lim, Math.min(lim, euler.current.x));
      camera.quaternion.setFromEuler(euler.current);
      invalidate();
    };
    const pu = (e: PointerEvent) => { if (e.pointerId === drag.current.pointerId) releasePointer(); };
    const hidden = () => { if (document.hidden) stop(); };
    const wheel = (e: WheelEvent) => {
      if (!shared.visible) return;
      e.preventDefault();
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      camera.position.addScaledVector(dir, -e.deltaY * 0.04);
      invalidate();
    };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    dom.addEventListener("pointerdown", pd);
    window.addEventListener("pointermove", pm);
    window.addEventListener("pointerup", pu);
    window.addEventListener("pointercancel", stop);
    dom.addEventListener("lostpointercapture", releasePointer);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", hidden);
    dom.addEventListener("wheel", wheel, { passive: false });
    return () => {
      stop();
      if (shared.stopControls === stop) shared.stopControls = undefined;
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      dom.removeEventListener("pointerdown", pd);
      window.removeEventListener("pointermove", pm);
      window.removeEventListener("pointerup", pu);
      window.removeEventListener("pointercancel", stop);
      dom.removeEventListener("lostpointercapture", releasePointer);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", hidden);
      dom.removeEventListener("wheel", wheel);
    };
  }, [camera, gl, invalidate, shared]);
  useFrame(() => {
    if (!shared.visible) return;
    const k = keys.current;
    const boost = k["ShiftLeft"] || k["ShiftRight"] ? 2.4 : 1;
    const speed = 18 * shared.gestureDelta * boost;
    const { fwd, right, move } = vectors;
    camera.getWorldDirection(fwd);
    right.crossVectors(fwd, camera.up).normalize();
    move.set(0, 0, 0);
    if (k["KeyW"] || k["ArrowUp"]) move.add(fwd);
    if (k["KeyS"] || k["ArrowDown"]) move.sub(fwd);
    if (k["KeyD"] || k["ArrowRight"]) move.add(right);
    if (k["KeyA"] || k["ArrowLeft"]) move.sub(right);
    if (k["Space"]) move.y += 1;
    if (k["KeyC"]) move.y -= 1;
    if (move.lengthSq() > 0) {
      camera.position.addScaledVector(move.normalize(), speed);
    }
  });
  return null;
}

/** The sole source of follow-up frames: finite real news, or a held movement key. */
export function UniverseFrameDriver({ shared, sequence, documentVisible, reducedMotion }: {
  shared: Shared; sequence: number; documentVisible: boolean; reducedMotion: boolean;
}) {
  const { gl, invalidate } = useThree();
  const current = useRef({ sequence, documentVisible, reducedMotion });
  current.current = { sequence, documentVisible, reducedMotion };
  const intersecting = useRef(typeof IntersectionObserver === "undefined");
  const refresh = useCallback(() => {
    const state = current.current;
    const visible = intersecting.current && state.documentVisible && !document.hidden;
    shared.visible = visible;
    shared.demand.setPolicy(visible, state.reducedMotion);
    if (!visible || state.reducedMotion) {
      shared.skipThroughSeq = Math.max(shared.skipThroughSeq, state.sequence);
      shared.flash.clear(); shared.coreFlash.v = 0;
    }
    if (!visible) shared.stopControls?.();
    if (visible) invalidate();
  }, [invalidate, shared]);
  useEffect(() => {
    const observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(entries => {
      intersecting.current = entries.some(entry => entry.target === gl.domElement && entry.isIntersecting);
      refresh();
    });
    observer?.observe(gl.domElement);
    document.addEventListener("visibilitychange", refresh);
    refresh();
    return () => {
      observer?.disconnect(); document.removeEventListener("visibilitychange", refresh);
      shared.visible = false; shared.demand.setPolicy(false, current.current.reducedMotion);
      shared.stopControls?.();
    };
  }, [gl, refresh, shared]);
  useEffect(refresh, [documentVisible, reducedMotion, refresh]);
  useEffect(() => {
    if (shared.demand.news(sequence, performance.now())) invalidate();
    if (!shared.visible || reducedMotion) shared.skipThroughSeq = Math.max(shared.skipThroughSeq, sequence);
  }, [invalidate, reducedMotion, sequence, shared]);
  useFrame(() => {
    const frame = shared.demand.frame(performance.now());
    if (shared.generation !== frame.generation) { shared.flash.clear(); shared.coreFlash.v = 0; }
    shared.time = frame.time; shared.delta = frame.delta; shared.gestureDelta = frame.gestureDelta;
    shared.generation = frame.generation;
    if (frame.continue) invalidate();
  }, -100);
  return null;
}

// ===========================================================================
// NUCLEO AGI — lattice neural rotativo + corpo brilhante + glow.
// ===========================================================================
function AgiCore({ shared, crystal }: { shared: Shared; crystal: boolean }) {
  const shell = useRef<THREE.Mesh>(null);
  const shell2 = useRef<THREE.Mesh>(null);
  const body = useRef<THREE.Mesh>(null);
  const glow = useRef<THREE.Group>(null);
  const tint = crystal ? "#7af0ff" : "#aeb8ff";
  useFrame(() => {
    const t = shared.time;
    const cf = shared.coreFlash.v;
    if (shell.current) { shell.current.rotation.y = t * 0.22; shell.current.rotation.x = t * 0.11; }
    if (shell2.current) { shell2.current.rotation.y = -t * 0.16; shell2.current.rotation.z = t * 0.09; }
    if (glow.current) glow.current.scale.setScalar(1 + Math.sin(t * 1.2) * 0.05 + cf * 0.32);
    if (body.current) body.current.scale.setScalar(1 + cf * 0.16);
  });
  return (
    <group>
      <pointLight position={[0, 0, 0]} intensity={crystal ? 220 : 460} distance={170} color={tint} decay={2} />
      <mesh ref={body}>
        <sphereGeometry args={[1.5, 48, 48]} />
        <meshBasicMaterial color={crystal ? "#dffaff" : "#eef1ff"} toneMapped={false} />
      </mesh>
      <mesh ref={shell}>
        <icosahedronGeometry args={[2.9, 1]} />
        <meshBasicMaterial color={tint} wireframe transparent opacity={0.55} toneMapped={false} depthWrite={false} />
      </mesh>
      <mesh ref={shell2}>
        <icosahedronGeometry args={[3.7, 0]} />
        <meshBasicMaterial color={tint} wireframe transparent opacity={0.22} toneMapped={false} depthWrite={false} />
      </mesh>
      <group ref={glow}>
        <mesh><sphereGeometry args={[2.6, 32, 32]} /><meshBasicMaterial color={tint} transparent opacity={0.34} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>
        <mesh><sphereGeometry args={[5.0, 32, 32]} /><meshBasicMaterial color={tint} transparent opacity={0.14} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>
        <mesh><sphereGeometry args={[9.0, 24, 24]} /><meshBasicMaterial color={tint} transparent opacity={0.06} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>
      </group>
    </group>
  );
}

// ===========================================================================
// BRAIN — pacotes de DADOS REAIS (so `pulseBufRef`) viajando nucleo→ilha.
// ===========================================================================
type Packet = { id: string; t: number; speed: number; color: THREE.Color };
function Brain({ orbits, pulseBufRef, shared, crystal }: { orbits: Map<string, Orbit>; pulseBufRef?: MutableRefObject<PulseEvent[]>; shared: Shared; crystal: boolean }) {
  const MAXP = 240;
  const inst = useRef<THREE.InstancedMesh>(null);
  const halo = useRef<THREE.InstancedMesh>(null);
  const packets = useRef<Packet[]>([]);
  const lastSeq = useRef(0);
  const generation = useRef(shared.generation);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame(() => {
    const t = shared.time, dt = shared.delta;
    if (generation.current !== shared.generation) {
      packets.current = []; shared.flash.clear(); shared.coreFlash.v = 0;
      generation.current = shared.generation;
    }
    lastSeq.current = Math.max(lastSeq.current, shared.skipThroughSeq);
    // 1) SOMENTE eventos reais do socket → pacotes
    const buf = pulseBufRef?.current;
    if (buf && buf.length) {
      for (const ev of buf) {
        if (ev.seq > lastSeq.current && orbits.has(ev.tenantId)) {
          packets.current.push({ id: ev.tenantId, t: 0, speed: 0.5 + Math.random() * 0.32, color: packetColor(ev.status, crystal) });
          shared.coreFlash.v = 1;
          if (packets.current.length > MAXP) packets.current.shift();
        }
      }
      lastSeq.current = Math.max(lastSeq.current, buf[buf.length - 1].seq);
    }
    // 2) avanca + escreve instancias
    let active = 0;
    const alive: Packet[] = [];
    for (const pk of packets.current) {
      pk.t += dt * pk.speed;
      const o = orbits.get(pk.id);
      if (!o) continue;
      if (pk.t >= 1) { shared.flash.set(pk.id, 1); continue; }
      alive.push(pk);
      if (active >= MAXP) continue;
      const a = o.a0 + t * o.speed;
      const lift = liftOf(o.r);
      const mt = 1 - pk.t;
      const lx = 2 * mt * pk.t * (o.r * 0.5) + pk.t * pk.t * o.r;
      const ly = 2 * mt * pk.t * lift;
      dummy.position.set(lx * Math.cos(a), ly, lx * Math.sin(a));
      const pop = Math.sin(pk.t * Math.PI);
      dummy.scale.setScalar(0.42 + pop * 0.14);
      dummy.updateMatrix();
      inst.current?.setMatrixAt(active, dummy.matrix);
      inst.current?.setColorAt(active, pk.color);
      if (halo.current) {
        dummy.scale.setScalar(1.4 + pop * 0.5);
        dummy.updateMatrix();
        halo.current.setMatrixAt(active, dummy.matrix);
        halo.current.setColorAt(active, pk.color);
      }
      active++;
    }
    packets.current = alive;
    if (inst.current) {
      inst.current.count = active;
      inst.current.instanceMatrix.needsUpdate = true;
      if (inst.current.instanceColor) inst.current.instanceColor.needsUpdate = true;
    }
    if (halo.current) {
      halo.current.count = active;
      halo.current.instanceMatrix.needsUpdate = true;
      if (halo.current.instanceColor) halo.current.instanceColor.needsUpdate = true;
    }
    // 3) decai flashes
    shared.flash.forEach((v, k) => { if (v > 0) shared.flash.set(k, Math.max(0, v - dt * 1.9)); });
    shared.coreFlash.v = Math.max(0, shared.coreFlash.v - dt * 2.0);
  });

  return (
    <>
      <instancedMesh ref={halo} args={[undefined, undefined, MAXP]} frustumCulled={false}>
        <sphereGeometry args={[1, 12, 12]} />
        <meshBasicMaterial transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={inst} args={[undefined, undefined, MAXP]} frustumCulled={false}>
        <sphereGeometry args={[1, 16, 16]} />
        <meshBasicMaterial transparent opacity={1} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </instancedMesh>
    </>
  );
}

// ===========================================================================
// ILHA — ponte bifrost + no (planeta/cristal) + ping, em grupo que orbita.
// ===========================================================================
function PlanetMesh({ id, color, activityRef, shared }: { id: string; color: string; activityRef: MutableRefObject<Map<string, number>>; shared: Shared }) {
  const haloRef = useRef<THREE.Mesh>(null);
  const ringMat = useRef<THREE.MeshBasicMaterial>(null);
  const grp = useRef<THREE.Group>(null);
  useFrame(() => {
    const glow = Math.min(1.6, activityRef.current.get(id) ?? 0) + (shared.flash.get(id) ?? 0);
    if (grp.current) grp.current.scale.setScalar(1 + glow * 0.16);
    if (haloRef.current) (haloRef.current.material as THREE.MeshBasicMaterial).opacity = 0.14 + glow * 0.22;
    if (ringMat.current) ringMat.current.opacity = 0.32 + glow * 0.26;
  });
  return (
    <group ref={grp}>
      <mesh><sphereGeometry args={[0.66, 40, 40]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.6} roughness={0.5} metalness={0.1} /></mesh>
      <mesh ref={haloRef}><sphereGeometry args={[1.2, 24, 24]} /><meshBasicMaterial color={color} transparent opacity={0.18} blending={THREE.AdditiveBlending} side={THREE.BackSide} depthWrite={false} /></mesh>
      <mesh rotation={[Math.PI / 2 - 0.4, 0, 0.25]}><ringGeometry args={[1.0, 1.5, 80]} /><meshBasicMaterial ref={ringMat} color={color} transparent opacity={0.34} side={THREE.DoubleSide} depthWrite={false} /></mesh>
    </group>
  );
}

function CrystalMesh({ id, activityRef, shared }: { id: string; activityRef: MutableRefObject<Map<string, number>>; shared: Shared }) {
  const barRefs = useRef<(THREE.Mesh | null)[]>([]);
  const grp = useRef<THREE.Group>(null);
  const bars = useMemo(() => {
    const arr: { x: number; z: number; baseH: number; seed: number }[] = [];
    [{ r: 0, count: 1, h: 2.4 }, { r: 0.28, count: 6, h: 1.5 }, { r: 0.52, count: 10, h: 0.85 }].forEach((ring) => {
      for (let i = 0; i < ring.count; i++) {
        const ang = (i / ring.count) * Math.PI * 2 + ring.r;
        arr.push({ x: Math.cos(ang) * ring.r, z: Math.sin(ang) * ring.r, baseH: ring.h, seed: i * 1.7 + ring.r * 3 });
      }
    });
    return arr;
  }, []);
  useFrame(() => {
    const t = shared.time;
    const act = activityRef.current.get(id) ?? 0;
    const fl = shared.flash.get(id) ?? 0;
    if (grp.current) grp.current.rotation.y = t * 0.3;
    bars.forEach((b, i) => {
      const m = barRefs.current[i];
      if (m) m.scale.y = Math.max(0.08, b.baseH * (0.7 + 0.45 * Math.sin(t * 3 + b.seed)) * (1 + act * 0.5 + fl * 0.9));
    });
  });
  return (
    <group ref={grp}>
      {bars.map((b, i) => (
        <mesh
          key={i}
          position={[b.x, 0, b.z]}
          ref={(el: THREE.Mesh | null) => {
            barRefs.current[i] = el;
          }}
        >
          <boxGeometry args={[0.06, 1, 0.06]} />
          <meshBasicMaterial color={CYAN} transparent opacity={0.95} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function PingRing({ id, shared, color }: { id: string; shared: Shared; color: string }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const fl = shared.flash.get(id) ?? 0;
    if (ref.current) {
      ref.current.scale.setScalar(1 + (1 - fl) * 2.2);
      (ref.current.material as THREE.MeshBasicMaterial).opacity = fl * 0.7;
    }
  });
  return (
    <mesh ref={ref} rotation={[Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.95, 1.1, 56]} />
      <meshBasicMaterial color={color} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
  );
}

function Island({ tenant, orbit, mode, activityRef, shared, reqs }: { tenant: PlatformTenant; orbit: Orbit; mode: Mode; activityRef: MutableRefObject<Map<string, number>>; shared: Shared; reqs: number }) {
  const { t } = useTranslation();
  const crystal = mode === "crystal";
  const group = useRef<THREE.Group>(null);
  const mat = useRef<THREE.ShaderMaterial>(null);
  const r = orbit.r;
  const lift = liftOf(r);

  const tubeGeo = useMemo(() => {
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(r * 0.5, lift, 0), new THREE.Vector3(r, 0, 0));
    return new THREE.TubeGeometry(curve, 56, 0.16, 9, false);
  }, [r, lift]);

  const cols = useMemo(() => bifrostColors(crystal), [crystal]);
  const uniforms = useMemo(
    () => ({ uTime: { value: 0 }, uBright: { value: 0.4 }, uColA: { value: cols.a }, uColB: { value: cols.b }, uColC: { value: cols.c } }),
    [cols],
  );

  useFrame(() => {
    const t = shared.time;
    if (group.current) group.current.rotation.y = -(orbit.a0 + t * orbit.speed);
    if (mat.current) {
      mat.current.uniforms.uTime.value = t;
      const fl = shared.flash.get(tenant.id) ?? 0;
      const act = activityRef.current.get(tenant.id) ?? 0;
      mat.current.uniforms.uBright.value = 0.32 + Math.min(0.45, act * 0.22) + fl * 1.0;
    }
  });

  const nodeColor = `#${orbit.color.getHexString()}`;
  const pingColor = crystal ? "#9af6ff" : "#ffffff";
  return (
    <group ref={group}>
      <mesh geometry={tubeGeo}>
        <shaderMaterial ref={mat} vertexShader={BIFROST_VERT} fragmentShader={BIFROST_FRAG} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide} />
      </mesh>
      <group position={[r, 0, 0]}>
        {crystal ? <CrystalMesh id={tenant.id} activityRef={activityRef} shared={shared} /> : <PlanetMesh id={tenant.id} color={nodeColor} activityRef={activityRef} shared={shared} />}
        <PingRing id={tenant.id} shared={shared} color={pingColor} />
        <Html position={[0, crystal ? 2.3 : 1.55, 0]} center distanceFactor={28} wrapperClass="pu-label-wrap" zIndexRange={[10, 0]}>
          <div className={`pu-node-label ${crystal ? "is-crystal" : ""}`}>
            <strong>{tenant.name}</strong>
            <span>{t("platformPage.universe.nodeReqs", { count: reqs })}</span>
          </div>
        </Html>
      </group>
    </group>
  );
}

function OrbitRing({ r, color }: { r: number; color: THREE.Color }) {
  const points = useMemo(() => {
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      pts.push([Math.cos(a) * r, 0.02, Math.sin(a) * r]);
    }
    return pts;
  }, [r]);
  return <Line points={points} color={`#${color.getHexString()}`} transparent opacity={0.1} lineWidth={1} dashed dashScale={3} dashSize={0.4} gapSize={0.9} />;
}

export default function PlatformUniverse({ tenants, activityRef, countRef, pulseBufRef, pulse, live, onExit }: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("planets");
  const crystal = mode === "crystal";
  const sequence = pulseBufRef?.current.at(-1)?.seq ?? 0;
  const [shared] = useState<Shared>(() => ({
    flash: new Map(), coreFlash: { v: 0 }, demand: createFiniteFrameDemand(sequence),
    time: 0, delta: 0, gestureDelta: 0, generation: 0, visible: true, skipThroughSeq: sequence,
  }));
  const { dpr, isDocumentVisible, prefersReducedMotion } = useImmersiveRenderPolicy();
  const [liteAtMount] = useState(
    () => document.documentElement.getAttribute("data-ros-power") === "lite",
  );
  const glOptions = useMemo(() => ({ antialias: !liteAtMount, alpha: false }), [liteAtMount]);
  const cameraOptions = useMemo(() => ({ position: [0, 14, 36] as [number, number, number], fov: 58, near: 0.1, far: 1000 }), []);
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const exitScene = useCallback(() => exitRef.current(), []);

  const orbits = useMemo(() => {
    const map = new Map<string, Orbit>();
    const n = Math.max(tenants.length, 1);
    tenants.forEach((t, i) => {
      const hue = (228 + i * 12) % 360;
      map.set(t.id, {
        r: 9 + i * 5.6,
        a0: (i / n) * Math.PI * 2 + i * 0.6,
        speed: 0.045 - i * 0.0035,
        tilt: 0.35 + (i % 3) * 0.12,
        color: new THREE.Color().setHSL(hue / 360, 0.42, 0.76),
      });
    });
    return map;
  }, [tenants]);

  // The parent's req/s HUD tick must not reconcile the Three scene or invalidate it.
  // Real socket seq changes still update node counts and arm the finite driver.
  const scene = useMemo(() => (
      <Canvas
        /* Sem MSAA no modo leve (04/10/2026, `html[data-ros-power="lite"]`):
           numa GPU Intel o proprio Chromium marca "MSAA is slow"
           (`msaa_is_slow`, no brave://gpu do dono). Lido na criacao do
           contexto, que nao troca depois; a resolucao 1x do modo leve vem de
           lib/immersive-performance.ts. */
        gl={glOptions}
        camera={cameraOptions}
        dpr={dpr}
        frameloop="demand"
      >
        <UniverseFrameDriver shared={shared} sequence={sequence} documentVisible={isDocumentVisible} reducedMotion={prefersReducedMotion} />
        <color attach="background" args={[crystal ? "#04080d" : "#05060f"]} />
        <fog attach="fog" args={[crystal ? "#04080d" : "#05060f", 60, 165]} />
        <ambientLight intensity={0.4} />
        <Stars radius={150} depth={70} count={2200} factor={3.2} saturation={0} fade speed={0} />
        <Grid
          position={[0, -0.02, 0]}
          args={[340, 340]}
          infiniteGrid
          cellSize={2.6}
          cellThickness={0.5}
          sectionSize={13}
          sectionThickness={1}
          cellColor={crystal ? "#0e3a44" : "#172244"}
          sectionColor={crystal ? "#1f7d92" : "#34468a"}
          fadeDistance={135}
          fadeStrength={1.6}
        />
        <AgiCore shared={shared} crystal={crystal} />
        <Brain orbits={orbits} pulseBufRef={pulseBufRef} shared={shared} crystal={crystal} />
        {tenants.map((t) => {
          const orbit = orbits.get(t.id);
          if (!orbit) return null;
          return (
            <group key={t.id}>
              <OrbitRing r={orbit.r} color={crystal ? CYAN : orbit.color} />
              <Island tenant={t} orbit={orbit} mode={mode} activityRef={activityRef} shared={shared} reqs={countRef.current.get(t.id) ?? 0} />
            </group>
          );
        })}
        <FlyControls onExit={exitScene} shared={shared} />
      </Canvas>
  ), [activityRef, cameraOptions, countRef, crystal, dpr, exitScene, glOptions, isDocumentVisible, mode, orbits, prefersReducedMotion, pulseBufRef, sequence, shared, tenants]);

  return (
    <div className={`pu-overlay ${crystal ? "is-crystal" : ""}`} data-render-mode="on-demand">
      <div className="pu-vignette" />
      {scene}

      {/* HUD */}
      <div className="pu-hud">
        <div className="pu-panel pu-hud-tl">
          <span className="pu-brain"><BrainIcon size={19} /></span>
          <div>
            <div className="pu-kicker">{t("platformPage.universe.kicker")}</div>
            <div className="pu-title">{t("platformPage.universe.title")}</div>
          </div>
        </div>

        <div className="pu-hud-tr">
          <div className="pu-panel pu-modeswitch">
            <button type="button" className={crystal ? "" : "is-active"} onClick={() => setMode("planets")}>
              <OrbitIcon size={13} /> {t("platformPage.universe.planets")}
            </button>
            <button type="button" className={crystal ? "is-active" : ""} onClick={() => setMode("crystal")}>
              <Sparkles size={13} /> {t("platformPage.universe.crystals")}
            </button>
          </div>
          <div className="pu-panel pu-stat">
            <strong>{pulse}</strong>
            <div className="pu-stat-meta">
              <span>{t("platformPage.common.reqsPerSec")}</span>
              <span className={live ? "pu-live on" : "pu-live"}>{live ? t("platformPage.universe.live") : t("platformPage.universe.offline")}</span>
            </div>
          </div>
          <button type="button" className="pu-panel pu-exit" onClick={onExit}>
            <X size={16} /> {t("platformPage.universe.exit")} <kbd>Esc</kbd>
          </button>
        </div>

        <div className="pu-panel pu-controls">
          <span><kbd>WASD</kbd> {t("platformPage.universe.walk")}</span>
          <span className="pu-sep" />
          <span><kbd>{t("platformPage.universe.space")}</kbd><kbd>C</kbd> {t("platformPage.universe.upDown")}</span>
          <span className="pu-sep" />
          <span>{t("platformPage.universe.dragLook")}</span>
          <span className="pu-sep" />
          <span>{t("platformPage.universe.scrollZoom")}</span>
        </div>
      </div>
    </div>
  );
}
