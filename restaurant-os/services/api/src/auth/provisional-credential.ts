/**
 * A JANELA DA CREDENCIAL QUE A PLATAFORMA CONHECE.
 *
 * Quando o dono da plataforma define a senha de um cliente, dois seres humanos
 * passam a conhecer o mesmo segredo. Isso e aceitavel como ENTREGA e inaceitavel
 * como ESTADO PERMANENTE: sem prazo, a conta do cliente fica indistinguivel da
 * do operador para sempre, e nenhuma auditoria conserta isso depois.
 *
 * O prazo e a unica peca que faz a rotacao acontecer sem depender de ninguem
 * lembrar. Passada a janela, `AuthService.login` recusa a credencial provisoria
 * com a MESMA resposta do caminho de senha errada, e a conta volta a ter o
 * convite/link de uso unico como unica porta — que e onde ela deveria ter
 * voltado no primeiro acesso do titular.
 *
 * 72 HORAS, e nao um valor de ambiente. Uma env nova precisaria ser registrada
 * em `config/env.schema.ts` (o `validateEnv` devolve `parsed.data`, e o zod
 * descarta chave desconhecida — uma variavel nao registrada seria lida como
 * `undefined` em silencio, que e o pior desfecho possivel para um prazo de
 * seguranca). Uma constante versionada aqui e honesta: mudar o prazo e uma
 * mudanca de codigo revisavel, e o numero fica ao lado da razao dele.
 */
export const PROVISIONAL_CREDENTIAL_TTL_HOURS = 72;

const TTL_MS = PROVISIONAL_CREDENTIAL_TTL_HOURS * 3_600_000;

export type ProvisionalCredentialVerdict = 'USABLE' | 'EXPIRED' | 'ABSENT';

/**
 * `ABSENT` e `EXPIRED` sao DOIS desfechos e nao um porque a trilha precisa
 * distingui-los: "esta conta nunca teve senha" e "a senha entregue venceu" pedem
 * respostas operacionais diferentes, mesmo que a resposta HTTP seja identica.
 */
export function provisionalCredentialVerdict(
  provisionalPasswordAt: Date | null | undefined,
  now: Date = new Date(),
): ProvisionalCredentialVerdict {
  if (!provisionalPasswordAt) return 'ABSENT';
  const age = now.getTime() - provisionalPasswordAt.getTime();
  // Data no futuro (relogio torto, fixture) conta como recem-emitida, nunca
  // como vencida: falhar aberto aqui seria trancar o titular para fora por um
  // erro de relogio, e a janela ainda fecha assim que o tempo passa.
  return age <= TTL_MS ? 'USABLE' : 'EXPIRED';
}

/** A sessao precisa saber, e a tela precisa mostrar, que a troca esta pendente. */
export function mustChangePassword(user: {
  passwordConfiguredAt: Date | null;
  provisionalPasswordAt?: Date | null;
}): boolean {
  return (
    user.passwordConfiguredAt === null && Boolean(user.provisionalPasswordAt)
  );
}

/** Existing sessions must obey the same expiry as password login. */
export function hasExpiredProvisionalCredential(user: {
  passwordConfiguredAt?: Date | null;
  provisionalPasswordAt?: Date | null;
}): boolean {
  return (
    user.passwordConfiguredAt === null &&
    user.provisionalPasswordAt != null &&
    provisionalCredentialVerdict(user.provisionalPasswordAt) === 'EXPIRED'
  );
}
