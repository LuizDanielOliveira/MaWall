export type FloorSceneBounds = Readonly<{
  width: number;
  height: number;
}>;

export type FloorCamera = Readonly<{
  centerX: number;
  centerY: number;
  zoom: number;
}>;

export type FloorSceneState = Readonly<{
  bounds: FloorSceneBounds;
  camera: FloorCamera;
  selectedTableId: string | null;
  telemetryVersion: number;
}>;

export type FloorSceneAction =
  | { type: "select"; tableId: string | null }
  | { type: "fit" }
  | { type: "zoom"; zoom: number }
  | { type: "camera"; centerX: number; centerY: number; zoom: number }
  | { type: "pan"; deltaX: number; deltaY: number }
  | { type: "geometry"; bounds: FloorSceneBounds }
  | { type: "telemetry"; version: number };

export const FLOOR_CAMERA_MIN_ZOOM = 0.72;
export const FLOOR_CAMERA_MAX_ZOOM = 2.4;

function finiteDimension(value: number) {
  return Number.isFinite(value) ? Math.max(1, value) : 1;
}

function normalizeBounds(bounds: FloorSceneBounds): FloorSceneBounds {
  return {
    width: finiteDimension(bounds.width),
    height: finiteDimension(bounds.height),
  };
}

export function clampFloorZoom(value: number) {
  if (!Number.isFinite(value)) return 1;
  return Math.min(
    FLOOR_CAMERA_MAX_ZOOM,
    Math.max(FLOOR_CAMERA_MIN_ZOOM, Math.round(value * 100) / 100),
  );
}

export function fitFloorCamera(bounds: FloorSceneBounds): FloorCamera {
  const normalized = normalizeBounds(bounds);
  return {
    centerX: normalized.width / 2,
    centerY: normalized.height / 2,
    zoom: 1,
  };
}

function clampCamera(
  camera: FloorCamera,
  bounds: FloorSceneBounds,
): FloorCamera {
  const normalized = normalizeBounds(bounds);
  const zoom = clampFloorZoom(camera.zoom);
  const visibleWidth = normalized.width / zoom;
  const visibleHeight = normalized.height / zoom;
  const halfWidth = Math.min(normalized.width / 2, visibleWidth / 2);
  const halfHeight = Math.min(normalized.height / 2, visibleHeight / 2);

  return {
    centerX:
      zoom <= 1
        ? normalized.width / 2
        : Math.min(
            normalized.width - halfWidth,
            Math.max(halfWidth, camera.centerX),
          ),
    centerY:
      zoom <= 1
        ? normalized.height / 2
        : Math.min(
            normalized.height - halfHeight,
            Math.max(halfHeight, camera.centerY),
          ),
    zoom,
  };
}

export function createFloorSceneState(
  bounds: FloorSceneBounds,
  selectedTableId: string | null = null,
): FloorSceneState {
  const normalized = normalizeBounds(bounds);
  return {
    bounds: normalized,
    camera: fitFloorCamera(normalized),
    selectedTableId,
    telemetryVersion: 0,
  };
}

export function floorSceneReducer(
  state: FloorSceneState,
  action: FloorSceneAction,
): FloorSceneState {
  switch (action.type) {
    case "select":
      if (state.selectedTableId === action.tableId) return state;
      return {
        ...state,
        // Selection is deliberately a telemetry concern. Keeping the exact
        // camera object makes the invariant observable in tests and DevTools.
        camera: state.camera,
        selectedTableId: action.tableId,
      };
    case "telemetry":
      if (state.telemetryVersion === action.version) return state;
      return {
        ...state,
        camera: state.camera,
        telemetryVersion: action.version,
      };
    case "fit":
      return { ...state, camera: fitFloorCamera(state.bounds) };
    case "zoom":
      return {
        ...state,
        camera: clampCamera(
          { ...state.camera, zoom: action.zoom },
          state.bounds,
        ),
      };
    case "camera":
      return {
        ...state,
        camera: clampCamera(
          {
            centerX: action.centerX,
            centerY: action.centerY,
            zoom: action.zoom,
          },
          state.bounds,
        ),
      };
    case "pan":
      return {
        ...state,
        camera: clampCamera(
          {
            ...state.camera,
            centerX: state.camera.centerX + action.deltaX,
            centerY: state.camera.centerY + action.deltaY,
          },
          state.bounds,
        ),
      };
    case "geometry": {
      const bounds = normalizeBounds(action.bounds);
      if (
        bounds.width === state.bounds.width &&
        bounds.height === state.bounds.height
      ) {
        return state;
      }
      return {
        ...state,
        bounds,
        camera: fitFloorCamera(bounds),
      };
    }
  }
}

export function floorCameraViewBox(state: FloorSceneState) {
  const width = state.bounds.width / state.camera.zoom;
  const height = state.bounds.height / state.camera.zoom;
  return {
    x: state.camera.centerX - width / 2,
    y: state.camera.centerY - height / 2,
    width,
    height,
  };
}
