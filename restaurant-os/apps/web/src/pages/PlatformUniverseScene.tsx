import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Billboard, Line, Text } from "@react-three/drei";
import { useMemo, useRef } from "react";
import * as THREE from "three";

export type PlatformUniverseNode = {
  id: string;
  name: string;
  requestCount: number;
  userCount: number;
  branchCount: number;
  glow: number;
  status?: number;
};

export type PlatformUniverseParticle = {
  tenantId: string;
  t: number;
  speed: number;
  color: string;
  createdAt?: number;
  duration?: number;
};

export type PlatformUniverseView = {
  yaw: number;
  pitch: number;
  zoom: number;
};

type PlatformUniverseSceneProps = {
  tenants: PlatformUniverseNode[];
  particles: PlatformUniverseParticle[];
  pulseRate: number;
  immersive?: boolean;
  view?: PlatformUniverseView;
  className?: string;
};

const core = new THREE.Vector3(0, 0.08, 0);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function nodePosition(index: number, total: number): THREE.Vector3 {
  const angle = (index / Math.max(total, 1)) * Math.PI * 2 - Math.PI / 2;
  const radiusX = total <= 3 ? 4.9 : 6.55;
  const radiusZ = total <= 3 ? 3.35 : 4.75;
  const x = Math.cos(angle) * radiusX;
  const z = Math.sin(angle) * radiusZ;
  const y = -0.34 + Math.sin(angle * 1.8) * 0.2;

  return new THREE.Vector3(x, y, z);
}

function curvePoints(to: THREE.Vector3, steps = 72): THREE.Vector3[] {
  const controlA = new THREE.Vector3(0, 0.8, to.z * 0.52);
  const controlB = new THREE.Vector3(to.x * 0.72, 0.54, to.z * 0.84);
  const points: THREE.Vector3[] = [];

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const inv = 1 - t;
    points.push(
      new THREE.Vector3(
        inv ** 3 * core.x +
          3 * inv ** 2 * t * controlA.x +
          3 * inv * t ** 2 * controlB.x +
          t ** 3 * to.x,
        inv ** 3 * core.y +
          3 * inv ** 2 * t * controlA.y +
          3 * inv * t ** 2 * controlB.y +
          t ** 3 * to.y,
        inv ** 3 * core.z +
          3 * inv ** 2 * t * controlA.z +
          3 * inv * t ** 2 * controlB.z +
          t ** 3 * to.z,
      ),
    );
  }

  return points;
}

function pointOnPath(points: THREE.Vector3[], t: number): THREE.Vector3 {
  if (points.length === 0) return core.clone();
  const safeT = clamp(t, 0, 1);
  const index = safeT * (points.length - 1);
  const left = Math.floor(index);
  const right = Math.min(points.length - 1, left + 1);
  const mix = index - left;

  return points[left].clone().lerp(points[right], mix);
}

function CameraRig({
  immersive,
  view,
}: {
  immersive: boolean;
  view?: PlatformUniverseView;
}) {
  const { camera } = useThree();

  useFrame(() => {
    const yaw = view?.yaw ?? -0.18;
    const pitch = view?.pitch ?? 0;
    const zoom = clamp(view?.zoom ?? 1, 0.72, 1.85);
    const distance = (immersive ? 15.8 : 13.2) / zoom;
    const target = new THREE.Vector3(0, immersive ? -0.52 : -0.44, 0);
    const desired = new THREE.Vector3(
      Math.sin(yaw) * distance,
      immersive ? 3.95 + pitch * 1.35 : 3.65,
      Math.cos(yaw) * distance,
    );

    camera.position.lerp(desired, immersive ? 0.13 : 0.06);
    camera.lookAt(target);
  });

  return null;
}

function StarField({ immersive }: { immersive: boolean }) {
  const positions = useMemo(() => {
    const count = immersive ? 650 : 250;
    const array = new Float32Array(count * 3);

    for (let i = 0; i < count; i += 1) {
      const a = Math.sin(i * 78.233) * 43758.5453;
      const b = Math.sin(i * 31.711 + 9.1) * 24634.6345;
      const c = Math.sin(i * 13.397 + 4.7) * 18373.1137;
      array[i * 3] = (a - Math.floor(a) - 0.5) * 26;
      array[i * 3 + 1] = 2.1 + (b - Math.floor(b)) * (immersive ? 10 : 7);
      array[i * 3 + 2] = (c - Math.floor(c) - 0.5) * 24;
    }

    return array;
  }, [immersive]);

  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        color="#b8c8ff"
        size={immersive ? 0.032 : 0.024}
        transparent
        opacity={0.56}
        sizeAttenuation
      />
    </points>
  );
}

function GroundGrid({ immersive }: { immersive: boolean }) {
  const gridRef = useRef<THREE.GridHelper>(null);

  useFrame(({ clock }) => {
    if (!gridRef.current) return;
    gridRef.current.position.z = (clock.elapsedTime * 0.16) % 1;
  });

  return (
    <group position={[0, -1.18, 0]}>
      <gridHelper
        ref={gridRef}
        args={[immersive ? 58 : 38, immersive ? 76 : 48, "#1b5c77", "#071f31"]}
      />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <planeGeometry args={[immersive ? 46 : 34, immersive ? 30 : 20, 1, 1]} />
        <meshBasicMaterial color="#050812" transparent opacity={0.42} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.012, 0]}>
        <circleGeometry args={[immersive ? 7.4 : 5.7, 96]} />
        <meshBasicMaterial
          color="#3befff"
          transparent
          opacity={immersive ? 0.055 : 0.04}
          wireframe
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.018, 0]}>
        <ringGeometry args={[immersive ? 3.9 : 3.1, immersive ? 4.05 : 3.22, 128]} />
        <meshBasicMaterial color="#8ca2ff" transparent opacity={0.18} />
      </mesh>
    </group>
  );
}

function CoreNode({ pulseRate, immersive }: { pulseRate: number; immersive: boolean }) {
  const groupRef = useRef<THREE.Group>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    if (groupRef.current) {
      const pulse = 1 + Math.sin(time * 2.7) * 0.045 + Math.min(pulseRate, 12) * 0.006;
      groupRef.current.scale.setScalar(pulse);
    }
    if (haloRef.current) {
      haloRef.current.scale.setScalar(1.05 + Math.sin(time * 1.8) * 0.08);
    }
    if (ringRef.current) {
      ringRef.current.rotation.y += 0.006;
      ringRef.current.rotation.x = Math.sin(time * 0.36) * 0.18;
    }
  });

  return (
    <group ref={groupRef} position={core}>
      <mesh ref={haloRef}>
        <sphereGeometry args={[immersive ? 1.85 : 1.18, 48, 48]} />
        <meshBasicMaterial color="#7f8dff" transparent opacity={0.15} depthWrite={false} />
      </mesh>
      <mesh>
        <sphereGeometry args={[immersive ? 0.5 : 0.34, 48, 48]} />
        <meshStandardMaterial
          color="#e5ecff"
          emissive="#687cff"
          emissiveIntensity={3.4}
          roughness={0.28}
          metalness={0.35}
        />
      </mesh>
      <group ref={ringRef}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[immersive ? 0.92 : 0.62, 0.008, 10, 128]} />
          <meshBasicMaterial color="#72edff" transparent opacity={0.78} />
        </mesh>
        <mesh rotation={[0.8, 0.35, 0.2]}>
          <torusGeometry args={[immersive ? 1.02 : 0.72, 0.006, 10, 120]} />
          <meshBasicMaterial color="#a1afff" transparent opacity={0.48} />
        </mesh>
      </group>
      <Billboard position={[0, immersive ? 0.86 : 0.58, 0]} follow>
        <Text
          fontSize={immersive ? 0.18 : 0.12}
          anchorX="center"
          anchorY="middle"
          color="#f5f8ff"
          outlineColor="#0a1020"
          outlineWidth={0.005}
        >
          API
        </Text>
      </Billboard>
    </group>
  );
}

function BeaconNode({
  node,
  position,
  index,
  immersive,
}: {
  node: PlatformUniverseNode;
  position: THREE.Vector3;
  index: number;
  immersive: boolean;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const glowRef = useRef<THREE.Mesh>(null);
  const glow = clamp(node.glow, 0, 1);
  const statusColor =
    node.status && node.status >= 500
      ? "#ff6f78"
      : node.status && node.status >= 400
        ? "#ffbd5d"
        : "#50eaff";

  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    if (groupRef.current) {
      groupRef.current.position.y =
        position.y + Math.sin(time * 1.05 + index * 1.7) * (immersive ? 0.07 : 0.045);
    }
    if (glowRef.current) {
      glowRef.current.scale.setScalar(1.1 + glow * 0.52 + Math.sin(time * 2 + index) * 0.04);
    }
  });

  const label = node.name.length > 22 ? `${node.name.slice(0, 19)}...` : node.name;
  const primary = node.requestCount > 0 || immersive;
  const beaconHeight = primary ? (immersive ? 1.92 : 1.38) : immersive ? 1.34 : 0.96;
  const labelHeight = beaconHeight + (immersive ? 0.64 : 0.38);

  return (
    <group ref={groupRef} position={position}>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[primary ? 0.66 : 0.45, 0.018, 12, 96]} />
        <meshBasicMaterial color={statusColor} transparent opacity={0.74 + glow * 0.2} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <ringGeometry args={[primary ? 0.38 : 0.26, primary ? 0.84 : 0.54, 96]} />
        <meshBasicMaterial color={statusColor} transparent opacity={0.08 + glow * 0.12} />
      </mesh>
      <mesh position={[0, -0.44, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[primary ? 0.34 : 0.23, primary ? 0.86 : 0.58, 4]} />
        <meshBasicMaterial color={statusColor} transparent opacity={0.1 + glow * 0.12} wireframe />
      </mesh>
      <mesh position={[0, beaconHeight / 2, 0]}>
        <cylinderGeometry args={[0.012, 0.02, beaconHeight, 12]} />
        <meshBasicMaterial color={statusColor} transparent opacity={0.58 + glow * 0.34} />
      </mesh>
      <mesh position={[0, beaconHeight * 0.62, 0]}>
        <cylinderGeometry args={[0.085, 0.018, beaconHeight * 0.76, 18]} />
        <meshBasicMaterial color={statusColor} transparent opacity={0.035 + glow * 0.055} depthWrite={false} />
      </mesh>
      <mesh ref={glowRef} position={[0, beaconHeight, 0]}>
        <sphereGeometry args={[primary ? 0.34 : 0.22, 32, 32]} />
        <meshBasicMaterial color={statusColor} transparent opacity={0.18 + glow * 0.18} depthWrite={false} />
      </mesh>
      <mesh position={[0, beaconHeight, 0]}>
        <sphereGeometry args={[primary ? 0.115 : 0.082, 32, 32]} />
        <meshStandardMaterial
          color="#dce7ff"
          emissive={statusColor}
          emissiveIntensity={2.1 + glow * 1.8}
          roughness={0.2}
          metalness={0.2}
        />
      </mesh>
      <Billboard position={[0, labelHeight, 0]} follow>
        <Text
          fontSize={immersive ? (primary ? 0.27 : 0.18) : 0.118}
          anchorX="center"
          anchorY="middle"
          color="#ffffff"
          outlineColor="#07101d"
          outlineWidth={immersive ? 0.014 : 0.01}
        >
          {label}
        </Text>
        <Text
          position={[0, immersive ? -0.28 : -0.14, 0]}
          fontSize={immersive ? 0.105 : 0.06}
          anchorX="center"
          anchorY="middle"
          color="#a9bed2"
          outlineColor="#07101d"
          outlineWidth={0.006}
        >
          {`${node.userCount} usuarios - ${node.branchCount} filiais - ${node.requestCount} reqs`}
        </Text>
      </Billboard>
    </group>
  );
}

function ConnectionLine({
  points,
  glow,
  status,
  immersive,
}: {
  points: THREE.Vector3[];
  glow: number;
  status?: number;
  immersive: boolean;
}) {
  const color =
    status && status >= 500
      ? "#ff6f78"
      : status && status >= 400
        ? "#ffbd5d"
        : "#66ecff";

  return (
    <Line
      points={points}
      color={color}
      lineWidth={immersive ? 0.9 + glow * 1.1 : 0.58 + glow * 0.8}
      transparent
      opacity={0.23 + glow * 0.45}
    />
  );
}

function RequestParticle({
  particle,
  points,
  immersive,
}: {
  particle: PlatformUniverseParticle;
  points: THREE.Vector3[];
  immersive: boolean;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const birth = particle.createdAt ?? performance.now() - particle.t * 1400;
  const duration = particle.duration ?? 1300;

  useFrame(() => {
    if (!meshRef.current) return;
    const progress = (performance.now() - birth) / duration;
    meshRef.current.visible = progress <= 1.08;
    meshRef.current.position.copy(pointOnPath(points, progress));
    const scale = immersive ? 1.2 : 0.88;
    meshRef.current.scale.setScalar(scale * (progress > 0.96 ? Math.max(0.15, 1.08 - progress) : 1));
  });

  return (
    <mesh ref={meshRef}>
      <sphereGeometry args={[immersive ? 0.055 : 0.036, 16, 16]} />
      <meshBasicMaterial color={particle.color} transparent opacity={0.94} depthWrite={false} />
    </mesh>
  );
}

function UniverseContent({
  tenants,
  particles,
  pulseRate,
  immersive,
  view,
}: Required<Omit<PlatformUniverseSceneProps, "className">>) {
  const groupRef = useRef<THREE.Group>(null);
  const nodeData = useMemo(() => {
    return tenants.map((tenant, index) => {
      const position = nodePosition(index, tenants.length);
      const points = curvePoints(position, immersive ? 92 : 68);
      return { tenant, position, points };
    });
  }, [immersive, tenants]);

  const byTenant = useMemo(() => {
    return new Map(nodeData.map((item) => [item.tenant.id, item]));
  }, [nodeData]);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    groupRef.current.rotation.y = Math.sin(clock.elapsedTime * 0.08) * 0.05;
  });

  return (
    <>
      <color attach="background" args={["#050812"]} />
      <fog attach="fog" args={["#050812", 8, immersive ? 24 : 18]} />
      <ambientLight intensity={0.48} />
      <pointLight position={[0, 4.8, 0]} intensity={2.7} color="#687cff" distance={18} />
      <pointLight position={[-4, 3, -6]} intensity={1.4} color="#58eaff" distance={16} />
      <CameraRig immersive={immersive} view={view} />
      <StarField immersive={immersive} />
      <GroundGrid immersive={immersive} />
      <group ref={groupRef}>
        {nodeData.map(({ tenant, points }) => (
          <ConnectionLine
            key={`${tenant.id}-line`}
            points={points}
            glow={tenant.glow}
            status={tenant.status}
            immersive={immersive}
          />
        ))}
        <CoreNode pulseRate={pulseRate} immersive={immersive} />
        {nodeData.map(({ tenant, position }, index) => (
          <BeaconNode
            key={tenant.id}
            node={tenant}
            position={position}
            index={index}
            immersive={immersive}
          />
        ))}
        {particles.slice(-220).map((particle, index) => {
          const data = byTenant.get(particle.tenantId);
          if (!data) return null;
          return (
            <RequestParticle
              key={`${particle.tenantId}-${particle.createdAt ?? index}-${index}`}
              particle={particle}
              points={data.points}
              immersive={immersive}
            />
          );
        })}
      </group>
    </>
  );
}

export function PlatformUniverseScene({
  tenants,
  particles,
  pulseRate,
  immersive = false,
  view,
  className,
}: PlatformUniverseSceneProps) {
  return (
    <Canvas
      className={className}
      style={{ background: "#050812" }}
      camera={{
        position: [0, immersive ? 5.2 : 4.2, immersive ? 13.8 : 11.4],
        fov: immersive ? 43 : 42,
        near: 0.1,
        far: 80,
      }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
      onCreated={({ gl, scene }) => {
        const background = new THREE.Color("#050812");
        gl.setClearColor(background, 1);
        scene.background = background;
      }}
    >
      <UniverseContent
        tenants={tenants}
        particles={particles}
        pulseRate={pulseRate}
        immersive={immersive}
        view={view ?? { yaw: -0.2, pitch: 0, zoom: 1 }}
      />
    </Canvas>
  );
}
