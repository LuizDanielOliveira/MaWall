/**
 * Loader singleton do Mapbox GL JS v3 por injecao de <script> + <link> do CDN
 * oficial — sem dependencia npm (o mapbox-gl fica FORA do bundle). A tipagem e
 * ESTRUTURAL e minima (apenas o que o motor MapboxDeliveryMap usa), com um unico
 * cast na resolucao do namespace via `window.mapboxgl`; o criterio e tsc limpo
 * sem @types novo e sem `namespace` (proibido pelo eslint do repo). Importante:
 * este modulo so pode ser importado de dentro do chunk lazy da rota de delivery
 * (nunca do entry) para nao vazar nada da Mapbox para o caminho critico. A
 * tela de Rotas (`RoutesDeliveries`) pede este modulo por `import()` so para
 * o `preloadMapboxGl`.
 */

// ---- tipagem estrutural minima de mapbox-gl --------------------------------
/** [lng, lat] — a ordem canonica do GL (oposta ao Leaflet). */
export type LngLatLike = [number, number];

export interface MapboxLngLatBounds {
  extend(point: LngLatLike | MapboxLngLatBounds): MapboxLngLatBounds;
  isEmpty(): boolean;
  getWest(): number;
  getEast(): number;
  getSouth(): number;
  getNorth(): number;
}

/** Feature GeoJSON de linha (rotas percorrida/restante/preview). */
export interface LineFeature {
  type: "Feature";
  geometry: { type: "LineString"; coordinates: LngLatLike[] };
  properties: Record<string, string | number>;
}

/** Feature GeoJSON de poligono (zonas como circulos aproximados). */
export interface PolygonFeature {
  type: "Feature";
  geometry: { type: "Polygon"; coordinates: LngLatLike[][] };
  properties: Record<string, string | number>;
}

/**
 * Feature GeoJSON de ponto (26/09/2026): os pinos LEVES — acima do teto de
 * marcadores HTML (lib/map-quality.ts), o destino vira um circulo desenhado
 * pelo proprio GL, com a cor de estado nas propriedades.
 */
export interface PointFeature {
  type: "Feature";
  geometry: { type: "Point"; coordinates: LngLatLike };
  properties: Record<string, string | number>;
}

export type GeoFeature = LineFeature | PolygonFeature | PointFeature;

export interface FeatureCollection {
  type: "FeatureCollection";
  features: GeoFeature[];
}

export interface MapboxGeoJSONSource {
  setData(data: FeatureCollection): void;
}

export interface LayerSpec {
  id: string;
  type: "line" | "fill" | "symbol" | "circle";
  source: string;
  "source-layer"?: string;
  minzoom?: number;
  slot?: string;
  filter?: unknown[];
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
}

export interface CameraOptions {
  padding?:
    number | { top: number; right: number; bottom: number; left: number };
  duration?: number;
  animate?: boolean;
  maxZoom?: number;
  center?: LngLatLike;
  zoom?: number;
  pitch?: number;
  bearing?: number;
  easing?: (progress: number) => number;
  essential?: boolean;
  retainPadding?: boolean;
}

export interface MapboxMapOptions {
  container: HTMLElement;
  style: string;
  center: LngLatLike;
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  pitch?: number;
  bearing?: number;
  projection?: string;
  attributionControl?: boolean | { compact?: boolean };
  cooperativeGestures?: boolean;
  antialias?: boolean;
  repaint?: boolean;
  logoPosition?: string;
  fadeDuration?: number;
}

/**
 * Opcoes de source GeoJSON. `lineMetrics` habilita `line-progress`, requisito
 * de `line-gradient` — e, por tabela, de `line-trim-offset`, que e como o
 * veiculo ao vivo anima sem reescrever geometria.
 */
export interface GeoJsonSourceSpec {
  type: "geojson";
  data: FeatureCollection;
  lineMetrics?: boolean;
}

export interface MapboxMap {
  on(type: string, listener: (event?: unknown) => void): MapboxMap;
  off(type: string, listener: (event?: unknown) => void): MapboxMap;
  once(type: string, listener: (event?: unknown) => void): MapboxMap;
  remove(): void;
  /**
   * Reajusta o canvas ao tamanho ATUAL do container. O GL JS dimensiona o
   * canvas no momento da criacao; se a casca crescer depois, ele nao segue
   * sozinho de forma confiavel e o mapa fica desenhando num retangulo menor.
   */
  resize(): void;
  addSource(id: string, source: GeoJsonSourceSpec | { type: "vector"; url: string }): void;
  getSource(id: string): MapboxGeoJSONSource | undefined;
  removeSource(id: string): void;
  addLayer(layer: LayerSpec, beforeId?: string): void;
  getLayer(id: string): unknown;
  removeLayer(id: string): void;
  /** Troca so uma paint property — nao re-tessela a geometria (barato por frame). */
  setPaintProperty(layerId: string, name: string, value: unknown): void;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
  /** Troca o estilo inteiro (tipo de mapa). Sources/layers proprios sao perdidos. */
  setStyle(style: string, options?: { diff?: boolean }): void;
  getStyle(): unknown;
  /** Config do estilo flagship (basemap): lightPreset, show3dObjects, etc. */
  getConfigProperty?(importId: string, configName: string): unknown;
  setConfigProperty(
    importId: string,
    configName: string,
    value: string | boolean,
  ): void;
  fitBounds(
    bounds: MapboxLngLatBounds | [LngLatLike, LngLatLike],
    options?: CameraOptions,
  ): void;
  jumpTo(options: {
    center?: LngLatLike;
    zoom?: number;
    pitch?: number;
    bearing?: number;
  }): void;
  panTo(center: LngLatLike, options?: CameraOptions): void;
  easeTo(options: CameraOptions): void;
  getBounds(): MapboxLngLatBounds | null;
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getPitch(): number;
  getBearing(): number;
  isStyleLoaded(): boolean;
  loaded(): boolean;
  /**
   * A projecao em vigor e a troca dela sem recriar o Map (GL JS v3). Opcionais
   * porque os dubles dos testes nao as tem; o motor chama com `?.`.
   */
  getProjection?(): { name: string } | null;
  setProjection?(projection: string): void;
  /** Alguma transicao de camera (arraste, zoom, rotacao, easeTo) em curso. */
  isMoving(): boolean;
  /**
   * As features desenhadas debaixo de um ponto da tela, nas camadas pedidas.
   * E como um clique num pino LEVE (camada circle) acha a entrega: o pino
   * leve nao tem elemento HTML para receber o clique.
   */
  queryRenderedFeatures?(
    point: { x: number; y: number },
    options?: { layers?: string[] },
  ): Array<{ properties?: Record<string, unknown> | null }>;
}

export interface MapboxMarkerOptions {
  element?: HTMLElement;
  anchor?: string;
}

export interface MapboxMarker {
  setLngLat(lngLat: LngLatLike): MapboxMarker;
  addTo(map: MapboxMap): MapboxMarker;
  remove(): MapboxMarker;
  getElement(): HTMLElement;
}

export interface MapboxGL {
  accessToken: string;
  /**
   * `mapboxgl.supported` — o pacote @mapbox/mapbox-gl-supported embutido no
   * GL JS. Lido na FONTE da 3.9.0 (mapbox-gl-dev.js e o minificado, os dois
   * iguais): o `_setupPainter` do Map pede o contexto com
   * `extend({}, supported.webGLContextAttributes, { failIfMajorPerformanceCaveat,
   * preserveDrawingBuffer, antialias })`. Nesta versao NAO existe opcao do Map
   * para `powerPreference` (nem para `pixelRatio`: o canvas segue
   * `window.devicePixelRatio`), e `contextCreateOptions` vai para o Painter,
   * nao para `getContext`. Este objeto e o unico caminho documentavel.
   */
  supported?: { webGLContextAttributes?: WebGLContextAttributes };
  Map: new (options: MapboxMapOptions) => MapboxMap;
  Marker: new (options?: MapboxMarkerOptions) => MapboxMarker;
  LngLatBounds: new (sw?: LngLatLike, ne?: LngLatLike) => MapboxLngLatBounds;
}

type MapboxWindow = Window & { mapboxgl?: MapboxGL };

// Versao fixada do flagship v3 (Standard style, predios 3D, globo, lightPreset).
const MAPBOX_GL_VERSION = "3.9.0";
const MAPBOX_ORIGIN = "https://api.mapbox.com";
const SCRIPT_SRC = `${MAPBOX_ORIGIN}/mapbox-gl-js/v${MAPBOX_GL_VERSION}/mapbox-gl.js`;
const STYLESHEET_HREF = `${MAPBOX_ORIGIN}/mapbox-gl-js/v${MAPBOX_GL_VERSION}/mapbox-gl.css`;
const STYLESHEET_MARK = "data-mapbox-gl";

let cachedLoad: Promise<MapboxGL> | null = null;

/**
 * O MAPA NA GPU DEDICADA DO MAC (04/10/2026).
 *
 * O QUE O DONO VIU. MacBook Pro 16" (2019, Intel), Brave: o brave://gpu dava
 * a Intel UHD 630 como ATIVA e a Radeon Pro 5500M inativa; ao arrastar o mapa
 * a UHD ia a 93-95%, e parado a carga aparecia na Radeon — ela e quem liga a
 * tela, e cada quadro desenhado na integrada era copiado para a dedicada.
 *
 * O QUE O CHROMIUM FAZ (lido na fonte: gpu_finch_features.cc,
 * `kEGLDualGPURendering`, LIGADO por padrao no Mac): um contexto WebGL que
 * pede `powerPreference: "high-performance"` e criado na GPU de alto
 * desempenho, enquanto o resto da pagina segue na de baixo consumo. Num Mac
 * de uma GPU so (chip Apple, MacBook Air) o pedido nao muda nada.
 *
 * POR QUE SO NO MAC. No Windows o Chromium nao troca de GPU pelo pedido do
 * contexto (quem escolhe e o sistema, por aplicativo), e o Windows do dono ja
 * e liso. `navigator.platform` e a mesma regua do `main.tsx`.
 *
 * Escreve no objeto compartilhado do GL JS (ver `supported` na interface):
 * vale para todo Map criado depois, inclusive o minimapa do endereco.
 */
export function preferHighPerformanceGpuOnMac(
  gl: Pick<MapboxGL, "supported">,
  platform: string = typeof navigator === "undefined" ? "" : navigator.platform,
): boolean {
  if (!/^Mac/.test(platform)) return false;
  const attributes = gl.supported?.webGLContextAttributes;
  if (!attributes) return false;
  try {
    attributes.powerPreference = "high-performance";
    return attributes.powerPreference === "high-performance";
  } catch {
    // Um SDK de terceiro pode congelar o objeto; isso nao impede abrir o mapa.
    return false;
  }
}

function ensureStylesheet(): void {
  if (document.querySelector(`link[${STYLESHEET_MARK}]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = STYLESHEET_HREF;
  link.setAttribute(STYLESHEET_MARK, MAPBOX_GL_VERSION);
  document.head.appendChild(link);
}

const PRELOAD_MARK = "data-mapbox-gl-preload";

/**
 * O SDK SEM ESCADA (18/10/2026).
 *
 * O QUE ESPERAVA. O `<script>` so era injetado no effect do motor, e o motor
 * so monta depois que os dados da Central chegam E o chunk dele
 * (`MapboxDeliveryMap-*.js`) baixa e renderiza. Tres degraus em fila antes de
 * pedir o maior arquivo da tela (1,5 MB; ~400 KB comprimido). Medido no
 * build de producao (`scripts/bench-delivery-mapbox-load.mjs`): o pedido do
 * SDK saia ~350 ms depois do chunk do motor no desktop.
 *
 * O QUE FAZ. Um `<link rel="preload" as="script">` para o MESMO endereco e o
 * CSS oficial, pedidos pela tela de Rotas assim que ela sabe que vai usar o
 * Mapbox. Nao executa nada: quem executa continua sendo `loadMapboxGl`, cujo
 * `<script>` (classico, sem `crossorigin`, como o preload) reaproveita a
 * resposta que ja chegou. Idempotente; com o SDK ja carregado, nada.
 *
 * E A CONEXAO DO ESTILO (19/10/2026). O SDK vem por `<script>` classico (o
 * pool de conexoes COM credenciais), mas o estilo, os tiles e os glifos vem
 * por `fetch` CORS sem credenciais: outro pool, outra conexao TLS com o mesmo
 * host, aberta so quando o `new Map` pede o estilo. O `preconnect` com
 * `crossorigin` abre essa conexao enquanto o SDK ainda baixa e avalia.
 */
export function preloadMapboxGl(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if ((window as MapboxWindow).mapboxgl?.Map || cachedLoad) return;
  ensureStylesheet();
  if (document.querySelector(`link[${PRELOAD_MARK}]`)) return;
  const connect = document.createElement("link");
  connect.rel = "preconnect";
  connect.href = MAPBOX_ORIGIN;
  connect.crossOrigin = "anonymous";
  document.head.appendChild(connect);
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "script";
  link.href = SCRIPT_SRC;
  // Prioridade BAIXA: numa rede de celular os 400 KB do SDK nao podem passar
  // na frente dos chunks da doca, que o operador usa antes do mapa.
  link.setAttribute("fetchpriority", "low");
  link.setAttribute(PRELOAD_MARK, MAPBOX_GL_VERSION);
  document.head.appendChild(link);
}

/**
 * Injeta o script/CSS oficiais uma unica vez, seta o accessToken publico e
 * resolve com o namespace `mapboxgl`. Falha de rede/script rejeita com erro
 * claro e LIMPA o cache — um proximo mount pode tentar de novo. Se a lib ja
 * estiver presente, apenas reaplica o token e resolve.
 */
export function loadMapboxGl(token: string): Promise<MapboxGL> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(
      new Error("Mapbox GL requires a browser environment."),
    );
  }
  const win = window as MapboxWindow;
  const existing = win.mapboxgl;
  if (existing?.Map) {
    existing.accessToken = token;
    preferHighPerformanceGpuOnMac(existing);
    return Promise.resolve(existing);
  }
  if (cachedLoad) return cachedLoad;

  cachedLoad = new Promise<MapboxGL>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = (reason: string) => {
      cachedLoad = null;
      script.remove();
      reject(new Error(reason));
    };
    ensureStylesheet();
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => {
      const gl = (window as MapboxWindow).mapboxgl;
      if (gl?.Map) {
        gl.accessToken = token;
        preferHighPerformanceGpuOnMac(gl);
        resolve(gl);
      } else {
        fail("Mapbox GL script loaded without the mapboxgl namespace.");
      }
    };
    script.onerror = () =>
      fail(
        "Failed to load the Mapbox GL script. Check the network and the configured public token.",
      );
    document.head.appendChild(script);
  });
  return cachedLoad;
}
