import studioMaterialTokens from './studio-materials/demo.json';
import { studioT } from '../../i18n/studio-copy';
import type { RestaurantTable } from '../../lib/api';
import { CATALOG, createCatalogObject, type StudioDocument, type StudioObject } from './salon-studio-model';

export function createStudioDemo(): { document: StudioDocument; tables: RestaurantTable[] } {
  const now = new Date();
  const statuses: RestaurantTable['status'][] = ['AVAILABLE','OCCUPIED','ORDER_IN_PROGRESS','BLOCKED','AVAILABLE','DIRTY','WAITING_PAYMENT','AVAILABLE'];
  const tables: RestaurantTable[] = statuses.map((status, index) => ({
    id: `demo-table-${index + 1}`, tenantId: 'local-demo', branchId: 'local-demo', floorAreaId: null,
    code: String(index + 1).padStart(2, '0'), name: studioT('model.tableName', { code: String(index + 1).padStart(2, '0') }),
    capacity: 4, minCapacity: 1, status, currentSessionId: [1,2,6].includes(index) ? `demo-session-${index}` : null, sortOrder: index,
    sessions: [1,2,6].includes(index) ? [{ id: `demo-session-${index}`, partySize: index === 6 ? 3 : 2, waiterId: null,
      openedAt: new Date(now.getTime() - (index === 2 ? 24 : 37) * 60000).toISOString(), status: 'OPEN',
      bill: { id: `demo-bill-${index}`, status: 'OPEN', totalCents: index === 2 ? 12800 : 9600, paidCents: 0 },
    }] : [],
  }));
  const objects: StudioObject[] = tables.map((table, index) => {
    const item = CATALOG.find((entry) => entry.id === (['table-bistro', 'table-marble', 'table-bistro', 'table-marble', 'table-banquet', 'table-terrace', 'table-bistro', 'table-marble'][index]))!;
    const object = createCatalogObject(item, 'main', 225 + index % 4 * 280, 405 + Math.floor(index / 4) * 275);
    if (index === 4) { object.width = 180; object.height = 90; object.appearance.shape = 'rect'; object.appearance.seats = 6; }
    if ([0,3,5,7].includes(index)) object.appearance.accent = index % 2 ? studioMaterialTokens.chairLinen : studioMaterialTokens.chairForest;
    object.appearance.color = object.appearance.material === 'marble' ? studioMaterialTokens.tableMarble : studioMaterialTokens.tableWood;
    return { ...object, id: `demo-object-table-${index}`, tableId: table.id, label: table.name };
  });
  const furniture: [string,number,number,number?][] = [
    ['bar-cocktail',305,82], ['kitchen-bistro',920,78], ['cashier-classic',1120,872], ['bench-booth',68,340,90],
    ['plant-olive',55,65], ['plant-palm',575,82], ['plant-olive',1260,80], ['plant-palm',55,610], ['plant-olive',1240,755],
    ['planter',210,944], ['planter',1090,960], ['planter',1268,408,90], ['planter',27,777,90],
    ['shelf-wine',1260,600,270], ['window-arch',12,270,90], ['door-wood',12,500,90], ['art',1190,6],
    ['pendant-globe',160,155], ['pendant-globe',345,155], ['pendant-globe',545,155],
    ['pendant-rattan',760,165], ['pendant-rattan',1020,165], ['menu-board',930,930],
    ['rug',765,916], ['stanchion',765,977],
  ];
  furniture.forEach(([id,x,y,rotation], index) => {
    const object = createCatalogObject(CATALOG.find((entry) => entry.id === id)!, 'main', x, y);
    object.id = `demo-decor-${index}`; object.rotation = rotation ?? 0;
    if (id.startsWith('plant-')) { object.appearance.height = 1.85; object.appearance.color = studioMaterialTokens.plantPot; object.appearance.accent = studioMaterialTokens.plantFoliage; }
    if (id === 'bar-cocktail') { object.width = 470; object.appearance.color = studioMaterialTokens.barWood; object.appearance.accent = studioMaterialTokens.barBrass; }
    if (id === 'kitchen-bistro') { object.width = 530; object.appearance.color = studioMaterialTokens.kitchenBody; object.appearance.accent = studioMaterialTokens.kitchenCounter; }
    if (id === 'cashier-classic') { object.width = 155; object.appearance.color = studioMaterialTokens.cashierBody; object.appearance.accent = studioMaterialTokens.cashierBrass; }
    if (id === 'planter') { object.width = index === 10 ? 210 : 290; object.appearance.color = studioMaterialTokens.planterBody; object.appearance.height = 1.12; }
    if (id === 'art') { object.appearance.color = studioMaterialTokens.artFrame; object.appearance.accent = studioMaterialTokens.artCanvas; }
    if (id.startsWith('pendant-')) { object.appearance.color = studioMaterialTokens.pendantBody; object.appearance.accent = studioMaterialTokens.pendantBrass; }
    if (id === 'rug') { object.appearance.color = studioMaterialTokens.rugBody; object.appearance.accent = studioMaterialTokens.rugTrim; }
    if (id === 'stanchion') { object.appearance.color = studioMaterialTokens.stanchionBrass; object.appearance.accent = studioMaterialTokens.stanchionRope; }
    if (id === 'shelf-wine') { object.width = 110; object.appearance.color = studioMaterialTokens.wineShelf; }
    if (id === 'divider') { object.width = 240; object.appearance.height = .65; }
    if (id === 'bench-booth') { object.width = 205; object.height = 75; object.appearance.color = studioMaterialTokens.boothFabric; }
    objects.push(object);
  });
  const terrace: [string,number,number,number?][] = [
    ['table-terrace',210,280], ['table-terrace',475,280], ['sofa-lounge',200,80],
    ['bar-cafe',480,55], ['planter-floral',185,555], ['planter-floral',545,555],
    ['plant-palm',45,445], ['plant-olive',665,425], ['pendant-rattan',205,275], ['pendant-rattan',475,275],
    ['door-double',5,115,90], ['trolley-service',635,135],
  ];
  terrace.forEach(([id,x,y,rotation], index) => {
    const object = createCatalogObject(CATALOG.find((entry) => entry.id === id)!, 'terrace', x, y);
    object.id = `demo-terrace-${index}`; object.rotation = rotation ?? 0;
    object.appearance.accent = ['plant', 'planter'].includes(object.appearance.kind) ? studioMaterialTokens.terraceFoliage : studioMaterialTokens.terraceAccent;
    if (id === 'bar-cafe') object.width = 250;
    if (id === 'sofa-lounge') { object.width = 230; object.appearance.color = studioMaterialTokens.loungeFabric; }
    objects.push(object);
  });
  return { tables, document: { schema: 1, mapId: 'mawall-local-demo-materials', baseVersion: 1, objects, rooms: [{ id: 'main', name: studioT('model.mainRoom'), width: 1300, depth: 980, floor: 'walnut', wallColor: studioMaterialTokens.mainWall, boundary: true }, { id: 'terrace', name: studioT('model.terraceRoom'), width: 710, depth: 600, floor: 'oak', wallColor: studioMaterialTokens.terraceWall, boundary: true }], brightness: 1.2, brand: 'MAWALL', signSubtitle: '', signStyle: 'brass', signVisible: true, data: {} } };
}
