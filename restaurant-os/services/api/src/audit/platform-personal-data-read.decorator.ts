import { SetMetadata } from '@nestjs/common';

export const PLATFORM_PERSONAL_DATA_READ_KEY = 'platform_personal_data_read';

/**
 * O QUE ESTA ROTA LE DE UMA PESSOA, e por que o dono da plataforma pode ler.
 *
 * O `subjectTenantPath` sai da RESPOSTA, e nao do parametro da URL, de
 * proposito. O parametro nem sempre e um tenant (`/platform/provision-runs/:id`
 * carrega o id do run), e um parametro que nao existe no banco produziria uma
 * linha de auditoria para um acesso que nunca aconteceu — o 404 seria gravado
 * como leitura. Lendo da resposta, so vira registro o que de fato foi entregue.
 */
export type PlatformPersonalDataReadDeclaration = {
  /**
   * A FINALIDADE, escrita uma vez, na rota — nao digitada a cada clique.
   *
   * Esta e a resposta ao "por que voce leu os dados deste cliente?" que chega
   * meses depois. Ela mora aqui, e nao num campo de formulario, porque a
   * alternativa foi medida: o console de plataforma faz centenas de leituras
   * cross-tenant por hora (ver `platform-read-audit.service.ts`), e exigir
   * texto digitado em cada uma treinaria o operador a digitar "verificacao" —
   * uma constante escrita a mao, que e exatamente o defeito que esta frente
   * veio consertar em `tenant-context.service.ts`.
   *
   * A escada de atrito do repositorio fica coerente: LER a lista de
   * funcionarios de um cliente exige finalidade DECLARADA (aqui); AGIR COMO um
   * deles exige `ticketId` + `reason` + `consentReference` DIGITADOS a cada
   * sessao (`auth/dto/support-session.dto.ts`). O atrito acompanha o poder.
   */
  purpose: string;
  /**
   * Caminho, dentro da resposta, do id do cliente cujo dado foi lido. Aceita
   * pontos (`attempt.tenantId`). Sem valor resolvido a requisicao FALHA — ver
   * `platform-read-audit.interceptor.ts`.
   */
  subjectTenantPath: string;
  /**
   * Que dado pessoal a resposta carrega, por NOME DE CAMPO. Nunca valores: o
   * registro diz QUE o e-mail dos funcionarios foi lido, jamais QUAL era —
   * a mesma doutrina de `audit-personal-data-redaction.ts`.
   */
  records: readonly string[];
};

/**
 * Declara que uma rota de `/platform` devolve dado PESSOAL de um cliente.
 *
 * O decorador nao e documentacao: e o gatilho do registro. Toda rota que o
 * carrega passa a gravar uma linha de `AuditLog` na conta do cliente lido, e
 * `platform-personal-data-read.inventory.spec.ts` cobra, por igualdade de
 * conjunto, que nenhuma rota nova de `/platform` fique sem classificacao.
 */
export const PlatformPersonalDataRead = (
  declaration: PlatformPersonalDataReadDeclaration,
) => {
  const purpose = declaration.purpose.trim();
  const subjectTenantPath = declaration.subjectTenantPath.trim();

  /*
   * O piso de 40 caracteres e o dobro do que `@PublicRoute` cobra, e a razao e
   * o que cada texto precisa sustentar: la, um revisor decidindo se a porta
   * continua aberta; aqui, a resposta a um titular ou a um auditor sobre um
   * acesso especifico ao dado dele. "Suporte" cabe em doze caracteres e nao
   * responde nada.
   */
  if (purpose.length < 40) {
    throw new Error(
      '@PlatformPersonalDataRead exige finalidade escrita: por que o dono da plataforma pode ler o dado pessoal deste cliente?',
    );
  }

  if (
    !/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(
      subjectTenantPath,
    )
  ) {
    throw new Error(
      '@PlatformPersonalDataRead exige subjectTenantPath: o caminho, na resposta, do id do cliente lido.',
    );
  }

  const records = declaration.records
    .map((record) => record.trim())
    .filter((record) => record.length > 0);

  if (records.length === 0) {
    throw new Error(
      '@PlatformPersonalDataRead exige records: quais campos pessoais a resposta carrega.',
    );
  }

  return SetMetadata<string, PlatformPersonalDataReadDeclaration>(
    PLATFORM_PERSONAL_DATA_READ_KEY,
    Object.freeze({
      purpose,
      subjectTenantPath,
      records: Object.freeze(records),
    }),
  );
};
