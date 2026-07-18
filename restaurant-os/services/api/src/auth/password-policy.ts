import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as zxcvbnCommon from '@zxcvbn-ts/language-common';
import * as zxcvbnEn from '@zxcvbn-ts/language-en';
import * as zxcvbnPtBr from '@zxcvbn-ts/language-pt-br';

/**
 * Cargos cujas contas exigem senha forte SEMPRE (independente do toggle
 * "Exigir senha forte" da filial): quem pode gerir usuários, dinheiro e
 * configurações não pode ter senha adivinhável.
 */
export const PRIVILEGED_ROLE_KEYS = ['owner', 'admin', 'manager'];

/** Score mínimo zxcvbn (0-4) para contas privilegiadas. 3 = "safely unguessable". */
export const MIN_PRIVILEGED_SCORE = 3;

let estimator: ZxcvbnFactory | null = null;

function getEstimator(): ZxcvbnFactory {
  estimator ??= new ZxcvbnFactory({
    translations: zxcvbnPtBr.translations,
    graphs: zxcvbnCommon.adjacencyGraphs,
    dictionary: {
      ...zxcvbnCommon.dictionary,
      ...zxcvbnEn.dictionary,
      ...zxcvbnPtBr.dictionary,
    },
  });
  return estimator;
}

export function isPrivilegedRoleKey(key: string): boolean {
  return PRIVILEGED_ROLE_KEYS.includes(key);
}

/**
 * Avalia a senha de uma conta privilegiada. Retorna `null` se aceitável ou a
 * mensagem de erro (pt-BR) se fraca. `userInputs` (email, nome, nome da conta)
 * são penalizados pelo estimador — senha derivada da identidade é fraca.
 */
export function privilegedPasswordIssue(
  password: string,
  userInputs: Array<string | null | undefined> = [],
): string | null {
  const inputs = userInputs
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => [value, ...value.split(/[@.\s_-]+/)])
    .filter((value) => value.length >= 3);
  const result = getEstimator().check(password, inputs);
  if (result.score >= MIN_PRIVILEGED_SCORE) return null;
  const hint =
    result.feedback.warning ||
    result.feedback.suggestions[0] ||
    'Use uma frase longa com palavras não relacionadas entre si.';
  return `Senha fraca para conta privilegiada (dono/admin/gerente). ${hint}`;
}
