import studioMaterialTokens from './studio-materials/studio-scene.json';
import { useTranslation } from 'react-i18next';
import { studioT } from '../../i18n/studio-copy';
import { Component, Suspense, memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { StudioRetainedCanvas } from './StudioRetainedCanvas';
import { Html, OrbitControls } from '@react-three/drei';
import { StudioAdaptiveDpr } from './StudioAdaptiveDpr';
import { StudioLabelLayer } from './StudioLabelLayer';
import { useStudioLabelVisibility, type StudioLabelAnchor } from './studio-label-context';
import { estimateLabelWidth, stationLabelLift, tableLabelLift } from './studio-label-layout';
import { Group, MOUSE, OrthographicCamera, Plane, TOUCH, Vector2, Vector3 } from 'three';
import type { RestaurantTable } from '../../lib/api';
import type { SalonStudioSceneContext } from './SalonView';
import type { SalonSceneObjectSignal, SalonTableTelemetry } from './SalonLiveScene';
import { StudioModel } from './StudioDecor';
import { StudioContactShadow } from './StudioContactShadow';
import { StudioArchitecture } from './StudioArchitecture';
import { StudioFloorSurface } from './SalonStudioFloor';
import { StudioMaterialLighting, StudioSceneLighting } from './StudioMaterialLighting';
import { StudioSurfaceLibrary } from './StudioSurfaceMaterial';
import { StudioTableBadge } from './StudioTableBadge';
import { StudioArcadeOverlay } from './StudioArcadeOverlay';
import { StudioStaffAvatar } from './StudioStaffAvatar';
import { StudioStaffPlacement } from './StudioStaffPlacement';
import { StudioShadowCache } from './StudioShadowCache';
import { StudioStationEffects } from './StudioStationEffects';
import { studioStaffRole, studioStaffSettings } from './salon-staff-model';
import { arcadeGuestIndex, type ArcadeTableGuests } from './salon-arcade-model';
import type { SalonArcade, ArcadeTrip } from './useSalonArcade';
import { createStudioWebGLRenderer, type StudioRendererDefaults } from './studio-webgl-renderer';
import { STUDIO_OCCUPIED_STATUS, STUDIO_STATUS } from './studio-status';
import { StudioOccupancyGlow } from './StudioOccupancyGlow';
import { StudioCompactTable } from './StudioCompactTable';
import { studioSceneDetail, type StudioSceneDetail } from './studio-scene-quality';
import { studioRadialFalloff } from './studio-radial-falloff';
import { salonPointerWasTap } from './salon-view-model';
import { useStudioTheme, type StudioTheme } from './studio-theme';
import { retryableLazyComponent } from '../../lib/retryable-lazy';
import { guardStudioRendererFactory, observeStudioContextLoss } from './studio-renderer-lifecycle';
import { studioOperationalStationSignal, studioOperationalTone, studioStationSignalAnchors } from './studio-operational-marker';
import { type StudioDocument, type StudioObject, type StudioRoom } from './salon-studio-model';

// Local imported assets and software previews are absent from the production scene graph.
const ImportedModel = retryableLazyComponent(() => import('./StudioImportedModel').then(module => ({ default: module.StudioImportedModel })));
async function createStudioPreviewRenderer(defaultProps: StudioRendererDefaults) {
  const { createStudioRenderer } = await import('./studio-renderer');
  return createStudioRenderer(defaultProps);
}
/**
 * O SALAO 3D NO MODO LEVE (04/10/2026, `html[data-ros-power="lite"]`, ligado
 * por lib/power-mode.js no Mac com GPU fraca). A cena ja so desenha sob
 * demanda; o que sobra e o custo de CADA quadro na GPU integrada com tela
 * Retina. A resolucao acompanha o atributo ao vivo e ao reativar Activity;
 * so os atributos do contexto WebGL sao escolhidos na montagem:
 *  - resolucao 1x em vez de ate 1,5x: 2,25x menos pixels por quadro;
 *  - sem MSAA (`antialias`): na Intel o proprio Chromium marca "MSAA is
 *    slow" (workaround `msaa_is_slow`, visto no brave://gpu do dono).
 * Lido do atributo e nao de
 * design-system/v2/theme: o estudio tambem e empacotado sozinho
 * (vite.studio.config.ts) e nao precisa arrastar o tema para isso.
 */
function readStudioLite(): boolean {
  return typeof document !== 'undefined' && document.documentElement.getAttribute('data-ros-power') === 'lite';
}
function subscribeStudioLite(onChange: () => void) {
  const observer = new window.MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ros-power'] });
  return () => observer.disconnect();
}

const STUDIO_FULL_DPR: [number, number] = [1, 1.5];

export type StudioAsset = { id: string; name: string; bytes: ArrayBuffer };
/**
 * ESTACAO GANHA ROTULO? A resposta precisa ser a mesma em dois lugares — na
 * hora de desenhar e na hora de decidir sobreposicao — ou a camada reservaria
 * espaco para um rotulo que nao existe (e vice-versa).
 *
 * NA OPERACAO QUEM DA O ROTULO E O SINAL, NAO A FAMILIA DO MOVEL. Enquanto a
 * pergunta era "o kind esta em {bar, kitchen, cashier}?", as tres pecas de
 * cozinha que a regra da ancora acabou de calar continuavam com um balao SO DE
 * NOME: quatro caixas empilhadas sobre a mesma cozinha, uma poluicao trocada
 * por outra. Agora, sem sinal a peca nao fala — e como
 * `studioOperationalStationSignal` so entrega o agregado a ancora da familia,
 * sobra exatamente UM balao por area.
 *
 * CONSEQUENCIA DECLARADA: onde nao chega dado de operacao (a previa do estudio,
 * e o instante em que o editor salva e perde `editable`) nenhuma estacao mostra
 * balao; o nome da peca continua no inspetor e na planta 2D. No EDITOR nada
 * muda — ali so o `selected` acende o rotulo, como ja era.
 */
function hasStationLabel(object: StudioObject, selected: boolean, editing: boolean, stationSignal?: SalonSceneObjectSignal) {
  if (object.appearance.kind === 'table') return false;
  return selected || (!editing && !!stationSignal);
}

/**
 * A SALA NUNCA VIRA DE COSTAS.
 *
 * O salao tem duas paredes: a do fundo (z ~ 0) e a da esquerda (x ~ 0). A
 * camera nasce em (+x, +z) olhando para a esquina delas, entao as duas ficam
 * ATRAS do salao. Meia volta punha as duas na frente de tudo, e nao havia nada
 * na tela dizendo como voltar. O azimute do OrbitControls e atan2(x, z) do
 * deslocamento da camera: preso DENTRO do primeiro quadrante, x e z nunca
 * trocam de sinal e nenhuma parede pode passar na frente. Sobram quase 70
 * graus de giro — mais do que o suficiente para olhar por tras de uma coluna —
 * e o angulo de nascimento, atan2(13, 17) ~ 0,65 rad, cai dentro da faixa.
 *
 * Isto resolve o mesmo sintoma que "desenhar as quatro paredes" resolveria,
 * sem uma unica malha nova.
 */
const AZIMUTH_MIN = .18, AZIMUTH_MAX = Math.PI / 2 - .18;

type SceneProps = {
  document: StudioDocument; room: StudioRoom; editing: boolean; selectedId: string | null;
  tables: RestaurantTable[]; grid: boolean; labels: boolean; zoom: number; fitKey: number; focusObject?: StudioObject | null;
  requireWebGL?: boolean; onRendererUnavailable?: () => void; operational?: SalonStudioSceneContext;
  arcade: SalonArcade; assets?: StudioAsset[]; onSelect: (id: string | null) => void;
  onMove: (id: string, x: number, y: number) => void; onDragStart: () => void; onDragEnd: () => void;
  onCatalogDrop?: (id: string, x: number, y: number) => void;
  staffSelectedId?: string | null; onSelectStaff: (id: string) => void; onMoveStaff: (id: string, x: number, z: number) => void;
};
function StudioSceneError({ unavailable = false, onRetry }: { unavailable?: boolean; onRetry?: () => void }) {
  useTranslation();
  return <div className="studio-scene-error" role={unavailable ? 'status' : undefined}><strong>{unavailable ? studioT('operation.sceneUnavailable') : studioT('operation.sceneFailed')}</strong><p>{unavailable ? studioT('operation.sceneUnavailableHelp') : studioT('operation.sceneFailedHelp')}</p>{onRetry && <button type="button" onClick={onRetry}>{studioT('operation.retry')}</button>}</div>;
}

export class SceneBoundary extends Component<{ children: ReactNode; onUnavailable?: () => void }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  componentDidCatch() { this.props.onUnavailable?.(); }
  render() { return this.state.error ? <StudioSceneError onRetry={() => this.setState({ error: false })} /> : this.props.children; }
}

function RendererLifecycle({ onUnavailable }: { onUnavailable: () => void }) {
  const canvas = useThree(state => state.gl.domElement);
  useEffect(() => observeStudioContextLoss(canvas, onUnavailable), [canvas, onUnavailable]);
  return null;
}

function CameraFit({ room, zoom, fitKey, focus }: Pick<SceneProps, 'room' | 'zoom' | 'fitKey'> & { focus?: StudioObject }) {
  const camera = useThree(state => state.camera), size = useThree(state => state.size);
  const invalidate = useThree(state => state.invalidate);
  const lastFit = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    const inputs = [camera, room.width, room.depth, room.id, size.width, size.height, zoom, fitKey, focus, invalidate];
    // Activity reconnects effects. An unchanged request must preserve the
    // operator's pan/rotation/zoom rather than fitting the room a second time.
    if (lastFit.current?.every((value, index) => Object.is(value, inputs[index]))) return;
    lastFit.current = inputs;
    const cam = camera as OrthographicCamera;
    const w = room.width / 100, d = room.depth / 100;
    const center = focus ? new Vector3(focus.x / 100, (focus.appearance.elevation ?? 0) + focus.appearance.height * .48, focus.y / 100) : new Vector3(w / 2, .4, d / 2);
    cam.position.copy(center).add(new Vector3(13, focus ? 10 : 13.6, 17));
    cam.lookAt(center);
    const padding = focus?.appearance.kind === 'table' ? 1.1 : .5;
    const footprint = focus ? (focus.width + focus.height) / 100 + padding : w + d;
    const fit = focus
      ? Math.min(size.width / (footprint * .75 + .8), size.height / (focus.appearance.height + footprint * .4 + 1.2))
      : Math.min(size.width / (footprint * .77 + 1.2), size.height / (footprint * .43 + 3.4));
    cam.zoom = Math.min(220, Math.max(8, fit) * zoom);
    cam.updateProjectionMatrix(); invalidate();
  }, [camera, room.width, room.depth, room.id, size.width, size.height, zoom, fitKey, focus, invalidate]);
  return null;
}

function CatalogDropTarget({ onDrop }: { onDrop?: SceneProps['onCatalogDrop'] }) {
  const gl = useThree(state => state.gl), camera = useThree(state => state.camera);
  const raycaster = useThree(state => state.raycaster);
  useEffect(() => {
    if (!onDrop) return;
    const canvas = gl.domElement;
    const over = (event: DragEvent) => { if (event.dataTransfer?.types.includes('application/x-mawall-furniture')) event.preventDefault(); };
    const drop = (event: DragEvent) => {
      const id = event.dataTransfer?.getData('application/x-mawall-furniture'); if (!id) return;
      event.preventDefault(); const box = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new Vector2((event.clientX - box.left) / box.width * 2 - 1, -((event.clientY - box.top) / box.height * 2 - 1)), camera);
      const point = raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
      if (point) onDrop(id, point.x * 100, point.z * 100);
    };
    canvas.addEventListener('dragover', over); canvas.addEventListener('drop', drop);
    return () => { canvas.removeEventListener('dragover', over); canvas.removeEventListener('drop', drop); };
  }, [gl, camera, raycaster, onDrop]);
  return null;
}

const RoomFloor = memo(function RoomFloor({ room, brightness, grid, brand, subtitle, style, signVisible }: { room: StudioRoom; brightness: number; grid: boolean; brand: string; subtitle?: string; style?: StudioDocument['signStyle']; signVisible?: boolean }) {
  const w = room.width / 100, d = room.depth / 100;
  return <group>
    <StudioFloorSurface width={w} depth={d} material={room.floor} />
    {grid && <gridHelper args={[Math.max(w, d), Math.round(Math.max(w, d) * 2), studioMaterialTokens.gridMajor, studioMaterialTokens.gridMinor]} position={[w / 2, .018, d / 2]} />}
    <StudioArchitecture room={room} brand={brand} brightness={brightness} subtitle={subtitle} style={style} signVisible={signVisible} />
  </group>;
});


type SceneObjectProps = {
  object: StudioObject; table?: RestaurantTable; selected: boolean; editing: boolean; labels: boolean; asset?: StudioAsset; occupancy?: ArcadeTableGuests; pending?: ArcadeTrip[]; theme: StudioTheme;
  detail: StudioSceneDetail;
  stationSignal?: SalonSceneObjectSignal; telemetry?: SalonTableTelemetry; viewMode?: SalonStudioSceneContext['viewMode']; dimmed?: boolean; eligible?: boolean; picking?: boolean; pulsing?: boolean; onOpenTable?: (tableId: string) => void;
  staffSelected: boolean; onSelectStaff: SceneProps['onSelectStaff']; onMoveStaff: SceneProps['onMoveStaff'];
  onSelect: SceneProps['onSelect']; onMove: SceneProps['onMove']; onDragStart: () => void; onDragEnd: () => void; setDragging: (v: boolean) => void;
};

/** Camera label visibility changes must not reconcile furniture, halos or staff. */
const SceneObjectLabel = memo(function SceneObjectLabel({ object, table, selected, editing, stationSignal, telemetry, viewMode, dimmed, eligible, picking, pulsing, onOpenTable, onSelect, status, movement, tone }: Pick<SceneObjectProps,
  'object' | 'table' | 'selected' | 'editing' | 'stationSignal' | 'telemetry' | 'viewMode' | 'dimmed' | 'eligible' | 'picking' | 'pulsing' | 'onOpenTable' | 'onSelect'> & {
  status?: { name: string; color: string }; movement?: ArcadeTrip['kind']; tone: string;
}) {
  useTranslation();
  const { suppressed, moving } = useStudioLabelVisibility(object.id);
  const { appearance } = object;
  if (suppressed) return null;
  if (appearance.kind === 'table') return <Html position={[0, tableLabelLift(appearance), 0]} center style={{ pointerEvents: 'none' }} zIndexRange={selected ? [34, 32] : [30, 5]}>
    <StudioTableBadge table={table} label={object.label ?? studioT('operation.table')} selected={selected} editing={editing} status={status} movement={movement} telemetry={telemetry} viewMode={viewMode} dimmed={dimmed} eligible={eligible} picking={picking} pulsing={pulsing} tone={tone} onSelect={() => onSelect(object.id)} onOpen={table && onOpenTable ? () => onOpenTable(table.id) : undefined} />
  </Html>;
  if (moving && !selected) return null;
  // Captions remain accessible and never intercept a gesture on the map.
  return <Html position={[0, stationLabelLift(appearance), 0]} center style={{ pointerEvents: 'none' }} zIndexRange={[30, 5]}>
    <span className={`studio-object-label studio-place-label ${selected ? 'is-selected' : ''}`}><strong>{object.label}</strong>{!editing && stationSignal && <small className="studio-station-signal">{stationSignal.value} · {stationSignal.detail}</small>}</span>
  </Html>;
});

const SceneObject = memo(function SceneObject({ object, table, selected, editing, labels, asset, occupancy, pending, stationSignal, telemetry, viewMode, dimmed, eligible, picking, pulsing, theme, detail, onOpenTable, staffSelected, onSelectStaff, onMoveStaff, onSelect, onMove, onDragStart, onDragEnd, setDragging }: SceneObjectProps) {
  useTranslation();
  const group = useRef<Group>(null);
  const drag = useRef<{ pointer: number; point: Vector3; x: number; y: number; moved: boolean; element: Element | null } | null>(null);
  // Onde o dedo pousou. Quem seleciona e o SOLTAR (ver `salonPointerWasTap`).
  const press = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const raycaster = useThree(state => state.raycaster), invalidate = useThree(state => state.invalidate);
  const gl = useThree(state => state.gl);
  const w = object.width / 100, d = object.height / 100, appearance = object.appearance;
  const status = table ? STUDIO_STATUS[table.status] : undefined;
  const floorPlane = useMemo(() => new Plane(new Vector3(0, 1, 0), 0), []);
  const finishDrag = useCallback(() => {
    press.current = null;
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    try { (active.element as Element & { releasePointerCapture?: (id: number) => void } | null)?.releasePointerCapture?.(active.pointer); } catch { /* Capture may already have been cancelled by the browser. */ }
    setDragging(false); onDragEnd();
  }, [setDragging, onDragEnd]);
  // O GESTO MORRE SEM UM `pointerup`, E NAS DUAS TELAS. Palma no tablet,
  // rolagem do sistema, ponteiro que sai do canvas: o navegador manda
  // `pointercancel` e o soltar nunca chega. Se `press.current` sobreviver a
  // isso, o proximo soltar dentro do limiar seleciona ESTA peca sem o operador
  // a ter tocado — o mouse reusa sempre o mesmo `pointerId`, entao a guarda de
  // ponteiro nao pega. E a mesma troca de mesa fantasma que o limiar existe
  // para eliminar, e por isso a limpeza fica FORA do ramo de edicao.
  useEffect(() => {
    const canvas = gl.domElement;
    canvas.addEventListener('pointercancel', finishDrag);
    return () => canvas.removeEventListener('pointercancel', finishDrag);
  }, [gl, finishDrag]);
  // O resto e so do EDITOR: sem arrasto nao ha captura de ponteiro a devolver.
  useEffect(() => {
    if (!editing || object.locked) return;
    const canvas = gl.domElement;
    canvas.addEventListener('lostpointercapture', finishDrag);
    window.addEventListener('blur', finishDrag);
    return () => { canvas.removeEventListener('lostpointercapture', finishDrag); window.removeEventListener('blur', finishDrag); finishDrag(); };
  }, [gl, editing, object.locked, finishDrag]);
  useEffect(() => { if (!editing || object.locked) finishDrag(); }, [editing, object.locked, finishDrag]);
  function down(event: ThreeEvent<PointerEvent>) {
    if (event.button !== 0) return;
    // O APERTAR SO ANOTA ONDE O DEDO POUSOU. Selecionar aqui trocava a mesa
    // ativa em qualquer arrasto de camera que comecasse em cima de um movel —
    // e a selecao e o que arma a transferencia e a fusao de comandas.
    event.stopPropagation();
    press.current = { pointer: event.pointerId, x: event.nativeEvent.clientX, y: event.nativeEvent.clientY };
    if (!editing || object.locked) return;
    const hit = raycaster.ray.intersectPlane(floorPlane, new Vector3()); if (!hit) return;
    onDragStart(); setDragging(true);
    // No EDITOR o apertar JA e o comeco de uma edicao: a peca que a mao pegou
    // precisa aparecer no inspetor e com as alcas enquanto se move. Nao ha
    // camera a arrastar por cima dela — este ramo so roda com a peca destravada
    // e em edicao. Na operacao (e sobre peca travada) a funcao ja voltou acima,
    // e quem seleciona e o soltar.
    onSelect(object.id);
    const target = event.target as unknown as Element;
    (target as Element & { setPointerCapture?: (id: number) => void }).setPointerCapture?.(event.pointerId);
    drag.current = { pointer: event.pointerId, point: hit.clone(), x: object.x, y: object.y, moved: false, element: target };
  }
  function move(event: ThreeEvent<PointerEvent>) {
    if (!drag.current || drag.current.pointer !== event.pointerId) return;
    event.stopPropagation(); const hit = raycaster.ray.intersectPlane(floorPlane, new Vector3()); if (!hit) return;
    const x = drag.current.x + (hit.x - drag.current.point.x) * 100, y = drag.current.y + (hit.z - drag.current.point.z) * 100;
    if (Math.abs(x - drag.current.x) + Math.abs(y - drag.current.y) < 2 && !drag.current.moved) return;
    drag.current.moved = true; onMove(object.id, x, y); invalidate();
  }
  function up(event: ThreeEvent<PointerEvent>) {
    const started = press.current;
    press.current = null;
    // Clique unico continua sendo SELECIONAR; abrir a mesa e o duplo clique.
    if (started && started.pointer === event.pointerId && salonPointerWasTap(started, { x: event.nativeEvent.clientX, y: event.nativeEvent.clientY })) {
      event.stopPropagation(); onSelect(object.id);
    }
    if (!drag.current) return; event.stopPropagation();
    finishDrag();
  }
  const seatedIds = useMemo(() => !editing ? occupancy?.guestIds.filter(id => !pending?.some(trip => trip.kind !== 'exit' && trip.guestIds.includes(id))) ?? [] : [], [editing, occupancy?.guestIds, pending]);
  const seatedIndices = useMemo(() => seatedIds.map(arcadeGuestIndex), [seatedIds]);
  const occupiedSeats = seatedIds.length;
  const staffRole = studioStaffRole(appearance);
  const staff = studioStaffSettings(appearance);
  const tone = studioOperationalTone(telemetry, viewMode, status?.color);
  const haloTone = selected ? studioMaterialTokens.selectedHalo : eligible ? studioMaterialTokens.eligibleHalo : tone;
  const haloOpacity = dimmed ? .18 : selected || eligible ? 1 : .9;
  const heat = Number.isFinite(telemetry?.heat) ? Math.min(1, Math.max(0, telemetry!.heat)) : 0;
  const haloWidth = w + (appearance.kind === 'table' ? .8 : .2), haloDepth = d + (appearance.kind === 'table' ? .8 : .2);
  // Ocupacao vira luz no tema escuro. `occupancyGlow` e zero no claro, entao
  // de dia esta conta termina em 0 e nenhuma malha extra entra na cena.
  const glow = table && appearance.kind === 'table' && !editing && STUDIO_OCCUPIED_STATUS.has(table.status)
    ? theme.occupancyGlow * (dimmed ? .3 : 1) * (.62 + Math.min(4, occupiedSeats) / 4 * .38)
    : 0;
  return <group ref={group} position={[object.x / 100, (appearance.elevation ?? 0) + (appearance.kind === 'area' ? .025 : .015), object.y / 100]} rotation={[0, -object.rotation * Math.PI / 180, 0]} onPointerDown={down} onPointerMove={editing ? move : undefined} onPointerUp={up} onDoubleClick={table && onOpenTable && !editing && !picking ? event => { event.stopPropagation(); onOpenTable(table.id); } : undefined}>
    {glow > 0 && <StudioOccupancyGlow width={w * 1.2 + 2} depth={d * 1.2 + 2} color={theme.glowColor} opacity={glow} />}
    {!appearance.elevation && !['area', 'rug', 'wall', 'door', 'window', 'art', 'pendant'].includes(appearance.kind) && <StudioContactShadow width={w + (appearance.kind === 'table' ? 1.0 : .5)} depth={d + (appearance.kind === 'table' ? 1.0 : .5)} opacity={appearance.kind === 'table' ? .43 : .48} />}
    {appearance.kind === 'area' ? <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[w, d]} /><meshStandardMaterial color={appearance.color} roughness={.8} /></mesh>
      : asset ? <Suspense fallback={null}><ImportedModel asset={asset} width={w} depth={d} height={appearance.height} /></Suspense>
      : appearance.kind === 'table' && detail !== 'high' ? <StudioCompactTable appearance={appearance} width={w} depth={d} detail={detail} occupiedSeats={occupiedSeats} guestSeed={occupancy?.groupId ?? object.id} guestIndices={seatedIndices} />
      : <StudioModel kind={appearance.kind === 'stairs' ? 'stairs' : appearance.kind} variant={appearance.variant} text={appearance.text} width={w} depth={d} height={appearance.height} material={appearance.material} color={appearance.color} accent={appearance.accent} seats={appearance.seats} shape={appearance.shape} occupiedSeats={occupiedSeats} guestSeed={occupancy?.groupId ?? object.id} guestIndices={seatedIndices} />}
    {staffRole && staff.visible && <StudioStaffPlacement object={object} editing={editing} selected={staffSelected} onSelect={onSelectStaff} onMove={onMoveStaff} onDragStart={onDragStart} onDragEnd={onDragEnd} setDragging={setDragging}>
      <StudioContactShadow width={.56} depth={.52} opacity={.32} />
      <StudioStaffAvatar role={staffRole} seed={`${appearance.kind}:${object.label ?? appearance.variant ?? 'mawall'}`} uniform={staff.uniform} animated={!editing && staff.animated} />
    </StudioStaffPlacement>}
    {staffRole && <StudioStationEffects appearance={appearance} width={w} depth={d} enabled={!editing && staff.animated} />}
    {/* O ANEL NO CHAO E O MELHOR CANAL DA CENA: nao cobre ninguem, nao some,
      cresce com o zoom e custa zero DOM. Estava apagado por tres motivos
      somados — 6% de espessura, opacidade .7, e sem `toneMapped:false`, que
      fazia a cor de estado passar pelo mapeamento de tons da cena e chegar ao
      olho dessaturada e escurecida. O anel agora tem 12% de espessura, e o
      colchao chapado (uma caixa de 12 triangulos com alfa constante) virou um
      PLANO com o mesmo degrade radial que a sombra de contato e a poca de luz
      ja compartilham: mesmo numero de malhas, mesmo numero de chamadas de
      desenho, menos triangulos e nenhuma textura nova (`studioRadialFalloff`
      e uma so para o salao inteiro). O projetor SVG da previa ignora mapa de
      textura, e ali o halo continua chapado como era antes — e previa. */}
    {(selected || (!editing && status)) && <group>
      <mesh position={[0, .022, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[haloWidth / 2, haloDepth / 2, 1]}><ringGeometry args={[.88, 1, 48]} /><meshBasicMaterial color={haloTone} transparent opacity={haloOpacity} depthWrite={false} toneMapped={false} /></mesh>
      <mesh position={[0, .015, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[haloWidth, haloDepth, 1]}><planeGeometry args={[1, 1]} /><meshBasicMaterial map={studioRadialFalloff()} color={haloTone} transparent opacity={dimmed ? .05 : viewMode === 'heatmap' ? .16 + heat * .3 : .2} depthWrite={false} toneMapped={false} /></mesh>
      {selected && editing && [[-1,-1],[-1,1],[1,-1],[1,1]].map(([x,z]) => <mesh key={`${x}${z}`} position={[x * haloWidth / 2, .08, z * haloDepth / 2]}><boxGeometry args={[.09,.025,.09]} /><meshBasicMaterial color={studioMaterialTokens.resizeHandle} /></mesh>)}
    </group>}
    {labels && (appearance.kind === 'table' || hasStationLabel(object, selected, editing, stationSignal)) && <SceneObjectLabel object={object} table={table} selected={selected} editing={editing} stationSignal={stationSignal} telemetry={telemetry} viewMode={viewMode} dimmed={dimmed} eligible={eligible} picking={picking} pulsing={pulsing} onOpenTable={onOpenTable} onSelect={onSelect} status={status} movement={pending?.at(-1)?.kind} tone={tone} />}
    {/* O rotulo da estacao some enquanto a camera se move: em movimento ele e
      ilegivel de qualquer forma, e cada elemento absoluto reposicionado a cada
      quadro cobra caro justo no momento em que o quadro esta apertado. (O
      numero de treze que este comentario citava era a contagem da captura do
      dono ANTES da regra de uma ancora por area; com ela a cozinha dele deixou
      de contribuir com quatro baloes e passou a contribuir com um, entao a
      contagem nao e mais aquela — e o argumento nao dependia dela.)
      Parado, quem decide se ele cabe e a StudioLabelLayer. */}
    {/* NAO E BOTAO, E LEGENDA. Era um <button> com cursor de mao, aria-label
      "Selecionar {nome}" e pointerEvents auto — e nao selecionava nada: na
      operacao, `SalonStudioOperational.select` volta sem efeito para tudo que
      nao tem `tableId`, e uma estacao nao tem. No EDITOR a selecao de objeto
      existe, mas ali `hasStationLabel` so devolve `true` quando a peca JA esta
      selecionada, entao o clique tambem nao mudava nada. Nos dois lados ele so
      roubava o clique da cena que esta atras dele. Vira legenda: um <span>, sem
      foco e sem alvo de ponteiro — quem tira o ponteiro e o proprio <Html> do
      drei, com `pointerEvents: 'none'` no no que ele cria.
      E A LEGENDA CONTINUA SENDO LIDA EM VOZ ALTA. O primeiro conserto marcou
      `aria-hidden` aqui alegando que o nome ja estaria "no aria-label da
      propria peca da cena". Nao esta, e nao pode estar: as pecas do salao sao
      malhas WebGL pintadas num unico <canvas>, sem no de DOM onde pendurar
      rotulo — conferido, nao existe um unico `aria-label` neste arquivo, nem no
      painel de erro. Com o atributo, o nome da estacao e o valor da area sumiam
      por completo da arvore de acessibilidade da tela 3D de operacao: uma
      regressao de leitura que nao foi declarada. Texto de <span> ja e lido, nao
      recebe foco e nao rouba clique — o atributo nunca foi necessario para o
      objetivo do conserto original. */}
  </group>;
});

export const SalonStudioScene = memo(function SalonStudioScene(props: SceneProps) {
  const [dragging, setDragging] = useState(false);
  const [rendererFailed, setRendererFailed] = useState(false);
  // Uma leitura de tema para a cena inteira, feita FORA do <Canvas>: trocar o
  // tema muda numeros, nunca o renderer nem a arvore de objetos.
  const theme = useStudioTheme();
  const { onRendererUnavailable } = props;
  const markUnavailable = useCallback(() => setRendererFailed(true), []);
  const lite = useSyncExternalStore(subscribeStudioLite, readStudioLite, () => false);
  // DPR muda no renderer existente; a factory de contexto mantem sua identidade.
  const [rendererLiteAtMount] = useState(readStudioLite);
  const rendererFactory = useMemo(() => {
    const base = props.requireWebGL ? createStudioWebGLRenderer : createStudioPreviewRenderer;
    const factory = rendererLiteAtMount ? (defaults: StudioRendererDefaults) => base({ ...defaults, antialias: false }) : base;
    return guardStudioRendererFactory(factory, markUnavailable);
  }, [props.requireWebGL, markUnavailable, rendererLiteAtMount]);
  useEffect(() => { if (rendererFailed) onRendererUnavailable?.(); }, [rendererFailed, onRendererUnavailable]);
  const roomObjects = useMemo(() => props.document.objects.filter((o) => o.appearance.roomId === props.room.id), [props.document.objects, props.room.id]);
  const tableCount = useMemo(() => roomObjects.reduce((count, object) => count + Number(object.appearance.kind === 'table'), 0), [roomObjects]);
  const detail = studioSceneDetail(tableCount, lite);
  const dpr = lite || detail !== 'high' ? 1 : STUDIO_FULL_DPR;
  // A camera request keeps its own immutable snapshot. Dragging or resizing the
  // selected piece must not move the camera underneath the editor's pointer ray.
  const focus = props.focusObject && roomObjects.some(object => object.id === props.focusObject?.id) ? props.focusObject : undefined;
  // AS CAIXAS QUE A CAMADA VAI DISPUTAR.
  // A altura do ponto e a MESMA do <Html> correspondente: se as duas contas
  // divergirem, a camada decide sobre uma tela que nao e a que o operador ve.
  // As MESMAS entradas que fazem o CameraFit reescrever a camera. Sem isto a
  // camada decidiria a sobreposicao com a projecao antiga depois de um zoom.
  // Precisa ser um VALOR que muda, nao um memo estavel: o efeito da camada
  // compara por valor, e uma constante memoizada nunca dispararia recalculo.
  const cameraKey = `${props.zoom}:${props.fitKey}:${props.room.id}:${props.room.width}x${props.room.depth}:${focus?.id ?? ''}`;
  // UMA ANCORA POR AREA — E QUEM PASSA A LISTA E A CENA. `studioStationSignalAnchors`
  // escolhe, por sala e por familia, o unico movel que carrega o agregado. Sem
  // este mapa na mao, `studioOperationalStationSignal` responde pela FAMILIA e
  // toda peca de cozinha repete a mesma frase — foi exatamente o que a captura
  // do dono mostrou. `roomObjects` ja vem filtrado por sala; o `roomId` viaja
  // junto porque a funcao chaveia por sala e familia.
  const stationSignalAnchors = useMemo(() => studioStationSignalAnchors(roomObjects.map(object => ({
    id: object.id, kind: object.appearance.kind, type: object.type, width: object.width, height: object.height, roomId: object.appearance.roomId,
  }))), [roomObjects]);
  const labelAnchors = useMemo<StudioLabelAnchor[]>(() => {
    if (!props.labels) return [];
    const anchors: StudioLabelAnchor[] = [];
    for (const object of roomObjects) {
      if (focus && object.id !== focus.id) continue;
      const { appearance } = object;
      const selected = props.selectedId === object.id;
      if (appearance.kind === 'table') {
        anchors.push({ id: object.id, priority: selected ? 2 : 1,
          world: [object.x / 100, (appearance.elevation ?? 0) + tableLabelLift(appearance), object.y / 100],
          width: 58, height: 26 });
        continue;
      }
      const signal = studioOperationalStationSignal(object.id, appearance.kind, props.operational?.objectSignals, props.operational?.stationSignals, stationSignalAnchors);
      if (!hasStationLabel(object, selected, props.editing, signal)) continue;
      anchors.push({ id: object.id, priority: selected ? 2 : 0,
        world: [object.x / 100, (appearance.elevation ?? 0) + stationLabelLift(appearance), object.y / 100],
        width: estimateLabelWidth(object.label ?? '', signal && !props.editing ? `${signal.value} · ${signal.detail}` : ''),
        height: 26 });
    }
    return anchors;
  }, [props.labels, props.selectedId, props.editing, props.operational?.objectSignals, props.operational?.stationSignals, roomObjects, focus, stationSignalAnchors]);

  const cameraTarget: [number, number, number] = focus ? [focus.x / 100, (focus.appearance.elevation ?? 0) + focus.appearance.height * .48, focus.y / 100] : [props.room.width / 200, .4, props.room.depth / 200];
  const tripsByTable = useMemo(() => {
    const grouped = new Map<string, ArcadeTrip[]>();
    for (const trip of props.arcade.trips) if (trip.roomId === props.room.id) {
      for (const id of new Set([trip.fromTableId, trip.toTableId])) if (id) grouped.set(id, [...(grouped.get(id) ?? []), trip]);
    }
    return grouped;
  }, [props.arcade.trips, props.room.id]);
  const tableMap = useMemo(() => new Map(props.tables.map((table) => [table.id, table])), [props.tables]);
  if (rendererFailed) return <StudioSceneError unavailable onRetry={!props.onRendererUnavailable ? () => setRendererFailed(false) : undefined} />;
  // `shadows` booleano pede PCFSoftShadowMap, que o three 0.184 nao tem mais:
  // ele rebaixa para PCFShadowMap e o configure() do fiber (layout effect sem
  // deps, roda a cada render) reescreve de volta, ligando needsUpdate e
  // redesenhando o mapa de sombra inteiro. "percentage" e o mesmo
  // PCFShadowMap: os dois lados concordam e o StudioShadowCache passa a valer.
  return <SceneBoundary onUnavailable={props.onRendererUnavailable}><StudioRetainedCanvas orthographic frameloop="demand" shadows="percentage" dpr={dpr} performance={{ min: .55, debounce: 180 }} gl={rendererFactory} camera={{ position: [13, 14, 17], near: .1, far: 300, zoom: 42 }} onPointerMissed={(event) => { if (event.type === 'click' && !dragging) props.onSelect(null); }}>
    <StudioSurfaceLibrary>
    {/* NITIDEZ NO REPOUSO, FLUIDEZ NO MOVIMENTO.
      Arrastar a camera obriga um quadro novo a cada evento de ponteiro, e o
      quadro do salao e caro: 713 chamadas de desenho, medidas no showroom em
      09/09/2026. Numa tela de alta densidade ainda se multiplica por dpr 1,5 —
      2,25x os pixels. `regress` avisa o fiber que a camera esta em movimento e
      o StudioAdaptiveDpr baixa a resolucao ENQUANTO isso; 180 ms depois de a mao
      parar, ela volta ao maximo. O piso de .55 e o meio-termo que segura a
      leitura dos rotulos das mesas mesmo no pior caso. */}
    <StudioAdaptiveDpr dpr={dpr} />
    <RendererLifecycle onUnavailable={markUnavailable} />
    <StudioShadowCache layout={props.document} room={props.room} occupancy={props.arcade.guests} trips={props.arcade.trips} editing={props.editing} assets={props.assets} geometryKey={detail === 'high' ? undefined : `${detail}:${props.selectedId ?? ''}:${focus?.id ?? ''}`} />
    <StudioMaterialLighting theme={theme} />
    <StudioSceneLighting width={props.room.width / 100} depth={props.room.depth / 100} brightness={props.document.brightness} theme={theme} />
    <CameraFit room={props.room} zoom={props.zoom} fitKey={props.fitKey} focus={focus} />
    <CatalogDropTarget onDrop={props.editing ? props.onCatalogDrop : undefined} />
    <RoomFloor room={props.room} brightness={props.document.brightness} grid={props.editing && props.grid} brand={props.document.brand} subtitle={props.document.signSubtitle} style={props.document.signStyle} signVisible={props.document.signVisible} />
    <StudioLabelLayer anchors={labelAnchors} cameraKey={cameraKey}>
    {roomObjects.map((object) => <SceneObject key={object.id} object={object} table={object.tableId ? tableMap.get(object.tableId) : undefined} selected={props.selectedId === object.id} detail={props.selectedId === object.id || focus?.id === object.id ? 'high' : detail} editing={props.editing} occupancy={object.tableId ? props.arcade.guests.tables[object.tableId] : undefined} pending={object.tableId ? tripsByTable.get(object.tableId) : undefined} labels={props.labels && (!focus || object.id === focus.id)} stationSignal={studioOperationalStationSignal(object.id, object.appearance.kind, props.operational?.objectSignals, props.operational?.stationSignals, stationSignalAnchors)} telemetry={object.tableId ? props.operational?.telemetry.get(object.tableId) : undefined} viewMode={props.operational?.viewMode} dimmed={object.tableId ? props.operational?.dimmedTableIds.has(object.tableId) : undefined} eligible={object.tableId ? props.operational?.eligibleTableIds?.has(object.tableId) : undefined} picking={!!props.operational?.eligibleTableIds} pulsing={object.tableId ? props.operational?.pulsingTableIds.has(object.tableId) : undefined} theme={theme} onOpenTable={props.operational?.onOpenTable} asset={props.assets?.find((asset) => asset.id === object.appearance.assetId)} staffSelected={props.staffSelectedId === object.id} onSelectStaff={props.onSelectStaff} onMoveStaff={props.onMoveStaff} onSelect={props.onSelect} onMove={props.onMove} onDragStart={props.onDragStart} onDragEnd={props.onDragEnd} setDragging={setDragging} />)}
    </StudioLabelLayer>
    {!props.editing && <StudioArcadeOverlay trips={props.arcade.trips.filter(trip => trip.roomId === props.room.id)} finish={props.arcade.finishTrip} />}
    {/* UM DEDO DESLOCA. O padrao do three da ONE a rotacao, e era por isso que
      arrastar o salao num tablet o fazia girar: no mouse o botao esquerdo ja
      era PAN, mas o toque nunca acompanhou. Agora os dois lados dizem a mesma
      coisa — um ponteiro desloca, dois giram e aproximam.
      `enableDamping` continua falso de proposito: sob `frameloop="demand"` a
      inercia obrigaria quadros continuos depois de a mao ja ter parado. */}
    <OrbitControls key={`${props.room.id}-${props.fitKey}-${focus?.id ?? 'room'}`} makeDefault regress enabled={!dragging} target={cameraTarget} enableDamping={false} minPolarAngle={.3} maxPolarAngle={1.3} minAzimuthAngle={AZIMUTH_MIN} maxAzimuthAngle={AZIMUTH_MAX} minZoom={8} maxZoom={220} mouseButtons={{ LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }} touches={{ ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE }} />
    </StudioSurfaceLibrary>
  </StudioRetainedCanvas></SceneBoundary>;
});
