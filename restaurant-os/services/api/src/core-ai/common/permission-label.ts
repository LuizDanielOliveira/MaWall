import { PERMISSION_CATALOG } from '../../auth/rbac-catalog';

/**
 * COMO A SINAPSE FALA DE PERMISSAO.
 *
 * A pessoa ve as permissoes pelo nome na tela de cargos ("Gerenciar
 * produtos"), nunca pela chave ("product.manage"). Quando falta uma, a
 * Sinapse diz qual (pelo nome que a pessoa encontra) e onde se libera, em vez
 * de "procure um administrador".
 */

/** Onde se libera uma permissao, com os nomes do menu. */
export const PERMISSION_GRANT_PATH = 'Configurações > Usuários e cargos';

/** A permissao de quem libera as outras. */
export const PERMISSION_GRANTER = 'role.manage';

/** O nome da permissao como a tela de cargos mostra; a chave se nao achar. */
export function permissionLabel(key: string): string {
  return PERMISSION_CATALOG.find((entry) => entry.key === key)?.name ?? key;
}

/**
 * A frase pronta para o modelo repassar: o que falta e quem libera, ex.:
 * 'falta a permissão "Gerenciar produtos". Quem tem "Gerenciar perfis e
 * permissões" libera em Configurações > Usuários e cargos.'
 */
export function missingPermissionSentence(missing: readonly string[]): string {
  const names = missing.map((key) => `"${permissionLabel(key)}"`);
  return (
    `falta a permissão ${names.join(' e ')}. ` +
    `Quem tem "${permissionLabel(PERMISSION_GRANTER)}" libera em ${PERMISSION_GRANT_PATH}.`
  );
}
