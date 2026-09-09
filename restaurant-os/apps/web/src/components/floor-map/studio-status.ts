import studioMaterialTokens from './studio-materials/status.json';
import { studioT } from '../../i18n/studio-copy';
export const STUDIO_STATUS: Record<string, { name: string; color: string }> = {
  AVAILABLE: { get name() { return studioT('model.status.AVAILABLE'); }, color: studioMaterialTokens.available }, OCCUPIED: { get name() { return studioT('model.status.OCCUPIED'); }, color: studioMaterialTokens.occupied },
  WAITING_SERVICE: { get name() { return studioT('model.status.WAITING_SERVICE'); }, color: studioMaterialTokens.waitingService }, ORDER_IN_PROGRESS: { get name() { return studioT('model.status.ORDER_IN_PROGRESS'); }, color: studioMaterialTokens.occupied },
  WAITING_PAYMENT: { get name() { return studioT('model.status.WAITING_PAYMENT'); }, color: studioMaterialTokens.waitingPayment }, DIRTY: { get name() { return studioT('model.status.DIRTY'); }, color: studioMaterialTokens.cleaning }, BLOCKED: { get name() { return studioT('model.status.BLOCKED'); }, color: studioMaterialTokens.blocked },
};

/** Mesa com gente. DIRTY, BLOCKED e AVAILABLE nao acendem a poca do tema escuro. */
export const STUDIO_OCCUPIED_STATUS: ReadonlySet<string> = new Set([
  'OCCUPIED', 'ORDER_IN_PROGRESS', 'WAITING_SERVICE', 'WAITING_PAYMENT',
]);
