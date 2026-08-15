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

/**
 * O CAMINHO CONHECIDO PARA PASSAR, EM NUMEROS.
 *
 * O estimador nao tem regra de "N caracteres": ele mede o quanto a senha e
 * adivinhavel. Mas quem esta na tela de ativacao precisa de uma instrucao que
 * de para seguir, e nao de um score. Estes dois numeros sao a traducao pratica
 * da politica, e a tela de definir senha (apps/web) repete EXATAMENTE eles —
 * o contrato privileged-password-policy.test.mjs reprova se divergirem.
 */
export const PRIVILEGED_MIN_WORDS = 4;
export const PRIVILEGED_COMFORT_LENGTH = 14;

/** Codigo de maquina do 400: a tela liga a lista de requisitos por ele. */
export const PRIVILEGED_PASSWORD_CODE = 'PRIVILEGED_PASSWORD_WEAK';

/**
 * O que falta, em frases que o operador consegue executar. Vai no corpo do 400
 * (campo `requirements`) e tambem dentro da mensagem, porque nem todo cliente
 * desta rota e a nossa tela — curl e integracao tambem precisam da verdade.
 */
export const PRIVILEGED_PASSWORD_REQUIREMENTS: readonly string[] = [
  `Use uma frase com ${PRIVILEGED_MIN_WORDS} ou mais palavras não relacionadas (ou ${PRIVILEGED_COMFORT_LENGTH}+ caracteres misturando letras, números e símbolos).`,
  'Não use seu nome, seu e-mail nem o nome do restaurante.',
  'Não use sequências (123456, qwerty) nem letras repetidas (aaaa).',
];

export type PrivilegedPasswordVerdict = {
  code: typeof PRIVILEGED_PASSWORD_CODE;
  /** Frase completa: diz a nota, o minimo, a dica do estimador e o que falta. */
  message: string;
  score: number;
  minScore: number;
  requirements: string[];
};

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
 * Avalia a senha de uma conta privilegiada. Retorna `null` se aceitável ou o
 * veredito completo se fraca. `userInputs` (email, nome, nome da conta) são
 * penalizados pelo estimador — senha derivada da identidade é fraca.
 *
 * A mensagem NAO pode se resumir a "senha fraca": foi assim que o dono do
 * tenant novo tomou 400 duas vezes sem descobrir o que o servidor queria. Ela
 * cita a nota apurada, o minimo exigido, a dica do proprio estimador e a lista
 * executavel de requisitos.
 */
export function privilegedPasswordVerdict(
  password: string,
  userInputs: Array<string | null | undefined> = [],
): PrivilegedPasswordVerdict | null {
  const inputs = userInputs
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => [value, ...value.split(/[@.\s_-]+/)])
    .filter((value) => value.length >= 3);
  const result = getEstimator().check(password, inputs);
  if (result.score >= MIN_PRIVILEGED_SCORE) return null;
  const hint = result.feedback.warning || result.feedback.suggestions[0] || '';
  const message = [
    `Senha fraca para conta privilegiada (dono/admin/gerente): força ${result.score} de 4, e o mínimo é ${MIN_PRIVILEGED_SCORE}.`,
    hint,
    PRIVILEGED_PASSWORD_REQUIREMENTS.join(' '),
  ]
    .filter((part) => part.length > 0)
    .join(' ');
  return {
    code: PRIVILEGED_PASSWORD_CODE,
    message,
    score: result.score,
    minScore: MIN_PRIVILEGED_SCORE,
    requirements: [...PRIVILEGED_PASSWORD_REQUIREMENTS],
  };
}

/**
 * Fachada de uma linha para quem so precisa da frase (users.service). Mesma
 * politica, mesma mensagem — um unico lugar decide o que e senha fraca.
 */
export function privilegedPasswordIssue(
  password: string,
  userInputs: Array<string | null | undefined> = [],
): string | null {
  return privilegedPasswordVerdict(password, userInputs)?.message ?? null;
}
