import type { StudioAsset } from './SalonStudioScene';

export const MAX_STUDIO_ASSET_BYTES = 4 * 1024 * 1024;
export function validateStudioGlb(bytes: ArrayBuffer) {
  if (bytes.byteLength < 20 || bytes.byteLength > MAX_STUDIO_ASSET_BYTES) throw new Error('Use um modelo GLB de até 4 MB.');
  const view = new DataView(bytes);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.byteLength || view.getUint32(16, true) !== 0x4e4f534a) throw new Error('O arquivo precisa ser um GLB 2.0 válido.');
  const length = view.getUint32(12, true);
  if (20 + length > bytes.byteLength) throw new Error('O arquivo GLB está incompleto.');
  const data = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)).trim());
  if ([...(data.images ?? []), ...(data.buffers ?? [])].some((entry: { uri?: string }) => entry.uri && !entry.uri.startsWith('data:'))) throw new Error('Inclua as texturas dentro do GLB. Arquivos externos não são carregados.');
  if ((data.extensionsRequired ?? []).some((name: string) => /draco|meshopt|basisu/.test(name))) throw new Error('Exporte um GLB sem compressão Draco, Meshopt ou KTX2.');
  return bytes;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mawall-salon-studio-local-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('assets', { keyPath: 'id' });
    request.onerror = () => reject(new Error('Não foi possível acessar os objetos deste dispositivo.'));
    request.onsuccess = () => resolve(request.result);
  });
}
export async function saveStudioAsset(asset: StudioAsset) {
  const db = await openDatabase();
  try { await new Promise<void>((resolve, reject) => { const tx = db.transaction('assets', 'readwrite'); tx.objectStore('assets').put(asset); tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(new Error('Não foi possível guardar o objeto neste dispositivo.')); }); } finally { db.close(); }
}
export async function readStudioAssets(ids: string[]) {
  if (!ids.length) return [];
  const db = await openDatabase();
  try { return (await Promise.all(ids.map((id) => new Promise<StudioAsset | undefined>((resolve, reject) => { const r = db.transaction('assets').objectStore('assets').get(id); r.onsuccess = () => resolve(r.result as StudioAsset | undefined); r.onerror = () => reject(r.error); })))).filter((a): a is StudioAsset => !!a); } finally { db.close(); }
}
export function bytesToBase64(bytes: ArrayBuffer) {
  const view = new Uint8Array(bytes); let text = '';
  for (let i = 0; i < view.length; i += 8192) text += String.fromCharCode(...view.subarray(i, i + 8192));
  return btoa(text);
}
export function base64ToBytes(text: string) {
  if (text.length > MAX_STUDIO_ASSET_BYTES * 1.4) throw new Error('Modelo maior que 4 MB.');
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
}
