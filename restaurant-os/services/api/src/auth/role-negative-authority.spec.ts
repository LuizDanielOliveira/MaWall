import { ForbiddenException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { CashMovementType } from '@prisma/client';
import { BillsController } from '../bills/bills.controller';
import { CashMovementAuthorityGuard } from '../cash-registers/cash-movement-authority.guard';
import { CashRegistersController } from '../cash-registers/cash-registers.controller';
import { MercadoPagoLinkController } from '../payments/mercadopago-oauth.controller';
import { PaymentsController } from '../payments/payments.controller';
import { RolesController } from '../roles/roles.controller';
import { UsersController } from '../users/users.controller';
import { STREET_VENDOR_PERMISSION_KEYS } from '../users/users.service';
import type { AuthUser, JwtPayload } from './auth.types';
import { PermissionGuard } from './guards/permission.guard';
import { StepUpGuard } from './guards/step-up.guard';
import { SEED_ROLES, seedRolePermissionKeys } from './rbac-catalog';

/**
 * MATRIZ NEGATIVA POR PAPEL (P0-06 da Auditoria 360, item 11).
 *
 * A lacuna: não existia NENHUM teste enumerando o que cada papel NÃO pode. O
 * sistema tinha provas fartas do caminho feliz — o caixa fecha, o garçom
 * lança, a cozinha dá o passe — e nada afirmando que o garçom NÃO sangra, que
 * o caixa NÃO estorna, que a cozinha NÃO fecha caixa. Um `PUT
 * /roles/:id/permissions` mal revisado, ou uma linha a mais no seed, ampliava
 * poder de dinheiro sem derrubar um único teste.
 *
 * COMO ESTA MATRIZ É HONESTA:
 *
 *  1. O poder de cada papel NÃO é redigitado aqui: vem de
 *     `rbac-catalog.ts` — a mesma constante que `prisma/seed.ts` grava no
 *     banco e da qual `TenantsService` clona os cargos de toda conta nova.
 *  2. A recusa NÃO é simulada: cada célula roda a cadeia de guards REAL
 *     (`PermissionGuard` + os guards declarados no handler) contra os
 *     metadados REAIS dos controllers de produção.
 *  3. A tabela é EXAUSTIVA por complemento: `PODE` lista o que o papel pode;
 *     todo o resto do catálogo de ações é afirmado como recusa. Não existe
 *     célula "não sei" — ampliar um papel obriga a mexer aqui.
 *  4. Existe controle positivo: se um erro de fiação passasse a recusar
 *     TODO MUNDO em TUDO, a matriz ficaria verde por acidente. Por isso cada
 *     ação é afirmada como permitida a pelo menos um papel.
 *
 * FRONTEIRA DELIBERADA: aqui se julga AUTORIDADE (RBAC), não os degraus
 * seguintes. `StepUpGuard` (segundo fator) é uma barreira ADICIONAL sobre
 * `role.manage`/`user.manage`; a matriz exige que a recusa venha do RBAC
 * (mensagem `Permissão insuficiente`), justamente para que "negado por falta
 * de MFA" nunca seja confundido com "negado por falta de permissão".
 */

type ActionKey = keyof typeof ACTIONS;

const ACTIONS = {
  'caixa.abrir': {
    label: 'abrir o caixa',
    controller: CashRegistersController,
    handler: 'open',
  },
  'caixa.fechar': {
    label: 'fechar o caixa (conferência da gaveta)',
    controller: CashRegistersController,
    handler: 'close',
  },
  'caixa.reabrir': {
    label: 'reabrir um caixa já fechado',
    controller: CashRegistersController,
    handler: 'reopen',
  },
  'caixa.entrada': {
    label: 'lançar entrada de dinheiro',
    controller: CashRegistersController,
    handler: 'createMovement',
    body: { type: CashMovementType.IN },
  },
  'caixa.sangria': {
    label: 'SANGRAR o caixa',
    controller: CashRegistersController,
    handler: 'createMovement',
    body: { type: CashMovementType.WITHDRAWAL },
  },
  'caixa.saida': {
    label: 'tirar dinheiro como saída/despesa',
    controller: CashRegistersController,
    handler: 'createMovement',
    body: { type: CashMovementType.OUT },
  },
  'caixa.ajuste': {
    label: 'AJUSTAR o saldo esperado do caixa',
    controller: CashRegistersController,
    handler: 'createMovement',
    body: { type: CashMovementType.ADJUSTMENT },
  },
  'carteira.retirar': {
    label: 'retirar a carteira da filial para o cofre',
    controller: CashRegistersController,
    handler: 'withdrawWallet',
  },
  'conta.fechar': {
    label: 'fechar a conta do cliente',
    controller: BillsController,
    handler: 'close',
  },
  'conta.desconto': {
    label: 'aplicar desconto na conta',
    controller: BillsController,
    handler: 'applyDiscount',
  },
  'conta.estornar': {
    label: 'ESTORNAR um pagamento',
    controller: BillsController,
    handler: 'reversePayment',
  },
  /*
   * ===== O DINHEIRO QUE ENTRA PELO PROVEDOR =====
   *
   * Estas quatro ações entraram em 26/08/2026, junto do trilho do Mercado
   * Pago, e a matriz não as julgava. Ela cobria caixa, conta e RBAC — três
   * controllers — e nenhuma das superfícies novas de dinheiro.
   *
   * `conta.vincular_recebimento` é a mais consequente do arquivo inteiro, e
   * vale dizer por quê: as outras movem uma conta, um caixa, uma cobrança.
   * Esta move TODAS AS VENDAS FUTURAS da filial, e não produz um único
   * lançamento para alguém estranhar — a partir do vínculo, todo QR emitido
   * credita a conta nova e a operação segue exatamente igual. O dono
   * descobriria no extrato, semanas depois.
   *
   * O segundo fator é uma barreira ADICIONAL sobre ela (`payment.account.link`
   * em `financial-step-up-policy`), e não substitui esta matriz: MFA prova
   * QUEM está no teclado, RBAC decide QUEM pode. Aqui se julga a segunda.
   */
  'conta.vincular_recebimento': {
    label: 'VINCULAR a conta que recebe as vendas da filial',
    controller: MercadoPagoLinkController,
    handler: 'link',
  },
  'conta.desvincular_recebimento': {
    label: 'DESVINCULAR a conta que recebe as vendas da filial',
    controller: MercadoPagoLinkController,
    handler: 'unlink',
  },
  'cobranca.emitir_pix': {
    label: 'emitir cobrança Pix integrada de uma conta',
    controller: PaymentsController,
    handler: 'create',
  },
  'cobranca.estornar_pix': {
    label: 'ESTORNAR uma cobrança Pix integrada',
    controller: PaymentsController,
    handler: 'refund',
  },
  'cargo.conceder_permissao': {
    label: 'CONCEDER permissão a um cargo',
    controller: RolesController,
    handler: 'setPermissions',
  },
  'usuario.trocar_cargos': {
    label: 'trocar os cargos de um usuário',
    controller: UsersController,
    handler: 'setRoles',
  },
} as const satisfies Record<
  string,
  {
    label: string;
    controller: { prototype: object };
    handler: string;
    body?: Record<string, unknown>;
  }
>;

const ALL_ACTIONS = Object.keys(ACTIONS) as ActionKey[];

/**
 * O QUE CADA PAPEL PODE. Tudo que não estiver aqui é afirmado como RECUSA.
 *
 * As listas descrevem os cargos de fábrica do seed (mais o `street_vendor`,
 * que `UsersService` cria ao ligar a visão de rua). Elas não são a fonte do
 * poder — o poder vem de `rbac-catalog.ts`; são a EXPECTATIVA humana contra a
 * qual o catálogo é conferido.
 */
const PODE: Record<string, readonly ActionKey[]> = {
  // Dono: a conta inteira, inclusive conceder permissão.
  owner: ALL_ACTIONS,
  // Gerente: opera tudo, mas NÃO reescreve o RBAC (sem `role.manage`).
  manager: ALL_ACTIONS.filter(
    (action) => action !== 'cargo.conceder_permissao',
  ),
  /**
   * Caixa: dono da gaveta — e a linha onde a segregação de função vira PADRÃO,
   * não faculdade.
   *
   * Confere, fecha e sangra: ambos são o trabalho de quem opera a gaveta, e a
   * sangria move o saldo esperado junto com o dinheiro (a diferença de
   * fechamento continua honesta).
   *
   * NÃO AJUSTA. `ADJUSTMENT` não move dinheiro nenhum: reescreve o que o
   * sistema espera encontrar na gaveta — é a chave que transforma um furo em
   * "conferido". Deixá-la no cargo de fábrica era o achado inteiro do P0-06:
   * um par de mãos sacava e, no mesmo turno, calava a própria diferença. A
   * recusa abaixo é a prova de que a conta criada amanhã não nasce assim; e se
   * alguém devolver o ajuste ao cargo — no catálogo OU dissolvendo-o de volta
   * em `cash_register.manage` —, o vermelho aparece aqui.
   *
   * O que ele nunca teve, e continua sem: ESTORNAR pagamento e mexer em RBAC.
   */
  cashier: [
    'caixa.abrir',
    'caixa.fechar',
    'caixa.reabrir',
    'caixa.entrada',
    'caixa.sangria',
    'caixa.saida',
    'carteira.retirar',
    'conta.fechar',
    'conta.desconto',
    // Emite o QR da conta do cliente; NAO estorna, e NAO decide para qual
    // conta bancaria o dinheiro vai.
    'cobranca.emitir_pix',
  ],
  // Garçom: encerra a conta da mesa e nada mais de dinheiro. Nenhuma chave de
  // caixa — nem a de leitura.
  waiter: ['conta.fechar', 'cobranca.emitir_pix'],
  // Produção: zero autoridade financeira.
  kitchen: [],
  bar: [],
  stock: [],
  viewer: [],
  /**
   * Vendedor de rua: cobra e encerra a PRÓPRIA venda. Enxerga o caixa
   * (`cash_register.view`) e é justamente por isso que ele é o caso mais
   * instrutivo da matriz: passa no `PermissionGuard` da rota de movimento e é
   * recusado depois, pelo `CashMovementAuthorityGuard`, quando o tipo pedido é
   * sangria, saída ou ajuste.
   */
  street_vendor: ['conta.fechar', 'cobranca.emitir_pix'],

  /**
   * ===== POSTURAS QUE O DONO PODE MONTAR =====
   *
   * Estas três linhas não são cargos do seed: são o `cashier` com chave a
   * menos ou a mais, exatamente como o dono faria na tela de Cargos. Elas
   * existem para que a matriz julgue a CHAVE e não o nome do cargo — e para
   * cobrir o mundo que a migração compatível preserva, que não é o mesmo que
   * a conta nova recebe.
   *
   * `caixa_pre_separacao` é a mais importante das três: é literalmente o Caixa
   * dos tenants que já existiam, onde `20260807230000` concedeu `adjust` a
   * quem tinha `manage`. Mantê-la aqui impede que a compatibilidade vire uma
   * afirmação de corredor — ela está julgada, célula por célula, ao lado da
   * postura de fábrica que a substitui nas contas novas.
   */
  // A postura estrita: quem CONFERE não tira dinheiro (e, por padrão, já não
  // ajusta). Um clique na tela de Cargos separa da linha `cashier`.
  conferente_puro: [
    'caixa.abrir',
    'caixa.fechar',
    'caixa.reabrir',
    'caixa.entrada',
    'conta.fechar',
    'conta.desconto',
    'cobranca.emitir_pix',
  ],
  // O Caixa dos tenants que JÁ EXISTIAM: ninguém perdeu poder no deploy.
  caixa_pre_separacao: [
    'caixa.abrir',
    'caixa.fechar',
    'caixa.reabrir',
    'caixa.entrada',
    'caixa.sangria',
    'caixa.saida',
    'caixa.ajuste',
    'carteira.retirar',
    'conta.fechar',
    'conta.desconto',
    'cobranca.emitir_pix',
  ],
  // Supervisão da gaveta: corrige o saldo esperado, mas não põe a mão no
  // dinheiro. Prova que as duas chaves são independentes de verdade — nenhuma
  // arrasta a outra.
  supervisor_sem_sangria: [
    'caixa.abrir',
    'caixa.fechar',
    'caixa.reabrir',
    'caixa.entrada',
    'caixa.ajuste',
    'conta.fechar',
    'conta.desconto',
    'cobranca.emitir_pix',
  ],
};

/** Linhas que NÃO vêm do seed — cargo derivado por revogação, ampliação ou visão. */
const PAPEIS_DERIVADOS: Record<string, readonly string[]> = {
  street_vendor: STREET_VENDOR_PERMISSION_KEYS,
  conferente_puro: revogado('cashier', ['cash_register.withdraw']),
  caixa_pre_separacao: ampliado('cashier', ['cash_register.adjust']),
  supervisor_sem_sangria: revogado(
    ampliado('cashier', ['cash_register.adjust']),
    ['cash_register.withdraw'],
  ),
};

function revogado(
  base: string | readonly string[],
  chaves: readonly string[],
): string[] {
  const atual = typeof base === 'string' ? seedRolePermissionKeys(base) : base;
  for (const chave of chaves) {
    if (!atual.includes(chave)) {
      throw new Error(
        `Revogação sem efeito: a base não tem "${chave}" — a postura derivada seria idêntica ao cargo`,
      );
    }
  }
  return atual.filter((key) => !chaves.includes(key));
}

function ampliado(roleKey: string, chaves: readonly string[]): string[] {
  const base = seedRolePermissionKeys(roleKey);
  for (const chave of chaves) {
    if (base.includes(chave)) {
      throw new Error(
        `Ampliação sem efeito: ${roleKey} JÁ tem "${chave}" — a postura derivada seria idêntica ao cargo, e a recusa correspondente na matriz viraria um verde vazio`,
      );
    }
  }
  return [...base, ...chaves];
}

/**
 * REDUNDÂNCIA PROPOSITAL contra o descuido mais provável: alguém ampliar um
 * papel editando a lista `PODE` acima junto com o seed, e a matriz seguir
 * verde. Estas afirmações são escritas à mão, ação por ação, e conferidas
 * TAMBÉM contra `PODE` — mexer numa sem mexer na outra quebra o teste.
 */
const SEM_CAIXA = [
  'waiter',
  'kitchen',
  'bar',
  'stock',
  'viewer',
  'street_vendor',
] as const;
const SEM_NADA = ['kitchen', 'bar', 'stock', 'viewer'] as const;

/** As três posturas derivadas do Caixa, para as recusas que valem para todas. */
const POSTURAS_DE_CAIXA = [
  'conferente_puro',
  'caixa_pre_separacao',
  'supervisor_sem_sangria',
] as const;

const NUNCA: Record<ActionKey, readonly string[]> = {
  'caixa.abrir': SEM_CAIXA,
  'caixa.fechar': SEM_CAIXA,
  'caixa.reabrir': SEM_CAIXA,
  'caixa.entrada': SEM_CAIXA,
  // A separação de função em uma linha: quem teve `withdraw` revogado não
  // sangra, mesmo continuando dono do fechamento.
  'caixa.sangria': [...SEM_CAIXA, 'conferente_puro', 'supervisor_sem_sangria'],
  'caixa.saida': [...SEM_CAIXA, 'conferente_puro', 'supervisor_sem_sangria'],
  'carteira.retirar': [
    ...SEM_CAIXA,
    'conferente_puro',
    'supervisor_sem_sangria',
  ],
  // A POSTURA DE FÁBRICA: o cargo `cashier` de conta nova NÃO ajusta. Quem
  // ajusta é a supervisão (owner/manager) ou um cargo que o dono ampliou de
  // propósito. Devolver o ajuste ao Caixa — no catálogo ou dissolvendo-o de
  // volta em `manage` — acende esta linha.
  'caixa.ajuste': [...SEM_CAIXA, 'cashier', 'conferente_puro'],
  'conta.fechar': SEM_NADA,
  'conta.desconto': SEM_CAIXA,
  // Estorno é a única saída de dinheiro que o Caixa NUNCA teve.
  'conta.estornar': ['cashier', ...SEM_CAIXA, ...POSTURAS_DE_CAIXA],
  /*
   * A CONTA QUE RECEBE E DE QUEM CONFIGURA A FILIAL, e de mais ninguem.
   *
   * `settings.manage` e a chave, e ela mora em owner e manager. O Caixa
   * emite QR o dia inteiro e NAO decide para qual banco o dinheiro vai —
   * que e exatamente a separacao que faz a emissao ser segura.
   */
  'conta.vincular_recebimento': [
    'cashier',
    ...SEM_CAIXA,
    ...POSTURAS_DE_CAIXA,
  ],
  'conta.desvincular_recebimento': [
    'cashier',
    ...SEM_CAIXA,
    ...POSTURAS_DE_CAIXA,
  ],
  // Emitir cobranca e trabalho de quem atende: so quem nao toca em dinheiro
  // fica de fora.
  'cobranca.emitir_pix': SEM_NADA,
  // Devolver dinheiro do provedor e a mesma autoridade de estornar pagamento:
  // owner e manager. O Caixa nunca teve, e o garcom muito menos.
  'cobranca.estornar_pix': ['cashier', ...SEM_CAIXA, ...POSTURAS_DE_CAIXA],
  'cargo.conceder_permissao': [
    'manager',
    'cashier',
    ...SEM_CAIXA,
    ...POSTURAS_DE_CAIXA,
  ],
  'usuario.trocar_cargos': ['cashier', ...SEM_CAIXA, ...POSTURAS_DE_CAIXA],
};

describe('Matriz negativa de autoridade por papel', () => {
  it('a matriz cobre TODOS os cargos de fábrica — nenhum papel novo entra sem decisão', () => {
    const seeded = SEED_ROLES.map((role) => role.key).sort();
    const julgados = Object.keys(PODE)
      .filter((key) => !(key in PAPEIS_DERIVADOS))
      .sort();
    expect(julgados).toEqual(seeded);
  });

  it('a segregação é a POSTURA DE FÁBRICA do Caixa, não uma faculdade que ninguém exerce', () => {
    /**
     * A defesa explícita da decisão — o que faltava quando `PODE.cashier`
     * apenas DOCUMENTAVA a permissividade herdada.
     *
     * O cargo Caixa de conta nova confere, fecha e sangra, e NÃO reescreve o
     * saldo esperado. Devolver `cash_register.adjust` ao seed derruba esta
     * afirmação antes mesmo das 13 células do papel — e o mesmo vale para o
     * outro caminho pelo qual uma conta nasce, o clone da conta-modelo, que
     * `rbac-catalog.spec.ts` e `clone-template-roles.spec.ts` cobrem.
     */
    const cashier = seedRolePermissionKeys('cashier');
    expect(cashier).toContain('cash_register.manage');
    expect(cashier).toContain('cash_register.withdraw');
    expect(cashier).not.toContain('cash_register.adjust');
  });

  it('as posturas derivadas são realmente diferentes do cargo de fábrica', () => {
    // Sem esta afirmação, uma postura poderia virar cópia do `cashier` (por
    // exemplo se as chaves novas sumissem do catálogo) e as recusas dela
    // virariam verdes vazios.
    expect(PAPEIS_DERIVADOS.conferente_puro).not.toContain(
      'cash_register.withdraw',
    );
    expect(PAPEIS_DERIVADOS.conferente_puro).toContain('cash_register.manage');
    // O mundo que a migração compatível preserva: quem tinha `manage` ganhou
    // `adjust` e segue com ele.
    expect(PAPEIS_DERIVADOS.caixa_pre_separacao).toContain(
      'cash_register.adjust',
    );
    expect(PAPEIS_DERIVADOS.caixa_pre_separacao).toContain(
      'cash_register.withdraw',
    );
    expect(PAPEIS_DERIVADOS.supervisor_sem_sangria).toContain(
      'cash_register.adjust',
    );
    expect(PAPEIS_DERIVADOS.supervisor_sem_sangria).not.toContain(
      'cash_register.withdraw',
    );
  });

  for (const roleKey of Object.keys(PODE)) {
    const permitidas = new Set<ActionKey>(PODE[roleKey]);
    const negadas = ALL_ACTIONS.filter((action) => !permitidas.has(action));

    describe(`papel ${roleKey}`, () => {
      if (negadas.length > 0) {
        it.each(celulas(negadas))(
          'NÃO pode $action ($label)',
          async ({ action, label }) => {
            const failure = await attempt(roleKey, action);
            if (!(failure instanceof ForbiddenException)) {
              throw new Error(
                `${roleKey} deveria ser recusado em "${label}" e não foi`,
              );
            }
            // A recusa tem de vir do RBAC, não de um degrau posterior
            // (segundo fator, validação de corpo, regra de negócio).
            expect(failure.message).toBe('Permissão insuficiente');
          },
        );
      }

      if (permitidas.size > 0) {
        it.each(celulas([...permitidas]))(
          'pode $action ($label)',
          async ({ action }) => {
            await expect(attempt(roleKey, action)).resolves.toBeNull();
          },
        );
      }
    });
  }

  it('as recusas escritas à mão são EXATAMENTE as recusas da tabela', () => {
    // Igualdade nos dois sentidos de propósito: escrever a mais denuncia uma
    // recusa que não existe; escrever a menos denuncia um papel ampliado sem
    // que ninguém tenha reescrito a matriz negativa.
    for (const action of ALL_ACTIONS) {
      const derivadas = Object.keys(PODE)
        .filter((roleKey) => !PODE[roleKey].includes(action))
        .sort();
      expect({ action, papeis: [...NUNCA[action]].sort() }).toEqual({
        action,
        papeis: derivadas,
      });
    }
  });

  it('controle positivo: nenhuma ação é recusada a todo mundo', () => {
    for (const action of ALL_ACTIONS) {
      const quemPode = Object.keys(PODE).filter((roleKey) =>
        PODE[roleKey].includes(action),
      );
      expect({ action, quemPode: quemPode.length > 0 }).toEqual({
        action,
        quemPode: true,
      });
    }
  });
});

/** Uma célula por ação, com a ação TIPADA (o nome do teste vem do rótulo). */
function celulas(
  acoes: readonly ActionKey[],
): { action: ActionKey; label: string }[] {
  return acoes.map((action) => ({ action, label: ACTIONS[action].label }));
}

/**
 * Roda a cadeia de guards REAL da ação e devolve o erro (ou `null` se passou).
 *
 * `PermissionGuard` primeiro — é ele que resolve a sessão e a autoridade —,
 * depois os guards declarados no próprio handler. Guard desconhecido derruba
 * o teste de propósito: barreira nova em rota de dinheiro exige decisão
 * explícita aqui, não um "pula o que eu não conheço".
 */
async function attempt(roleKey: string, action: ActionKey): Promise<unknown> {
  const step = ACTIONS[action];
  const authUser = actor(roleKey);
  const request = {
    user: payloadOf(authUser),
    authUser,
    body: 'body' in step ? { ...step.body } : {},
  };
  const context = {
    getHandler: () => handlerOf(step.controller, step.handler),
    getClass: () => step.controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;

  const chain: CanActivate[] = [
    new PermissionGuard(new Reflector(), usersServiceStub()),
    ...rbacGuardsOf(step.controller, step.handler),
  ];

  for (const guard of chain) {
    try {
      const allowed = await guard.canActivate(context);
      if (allowed !== true) {
        // `canActivate` também pode devolver Observable; descrever sem
        // `String(objeto)` evita um "[object Object]" inútil no relatório.
        const devolvido =
          typeof allowed === 'boolean' ? String(allowed) : typeof allowed;
        return new Error(`Guard devolveu ${devolvido} em ${action}`);
      }
    } catch (error) {
      return error;
    }
  }
  return null;
}

/**
 * Guards de AUTORIDADE declarados no handler. `StepUpGuard` é reconhecido e
 * deliberadamente NÃO executado (ver "fronteira deliberada" no topo); qualquer
 * outro guard é erro, para que ninguém adicione barreira nova a uma rota de
 * dinheiro sem passar por aqui.
 */
function rbacGuardsOf(
  controller: { prototype: object },
  handler: string,
): CanActivate[] {
  const declared =
    (Reflect.getMetadata(GUARDS_METADATA, handlerOf(controller, handler)) as
      unknown[] | undefined) ?? [];
  const guards: CanActivate[] = [];
  for (const guard of declared) {
    if (guard === CashMovementAuthorityGuard) {
      guards.push(new CashMovementAuthorityGuard());
      continue;
    }
    if (guard === StepUpGuard) {
      continue;
    }
    throw new Error(
      `Guard não catalogado em ${handler}: ${String(
        (guard as { name?: string })?.name ?? guard,
      )} — decida na matriz negativa antes de mergear`,
    );
  }
  return guards;
}

function handlerOf(
  controller: { prototype: object },
  name: string,
): (...args: never[]) => unknown {
  const handler: unknown = Reflect.get(controller.prototype, name);
  if (typeof handler !== 'function') {
    throw new Error(`Handler inexistente: ${name}`);
  }
  return handler as (...args: never[]) => unknown;
}

function actor(roleKey: string): AuthUser {
  const derivado = PAPEIS_DERIVADOS[roleKey];
  const permissions = derivado
    ? [...derivado]
    : [...seedRolePermissionKeys(roleKey)];
  return {
    id: `user-${roleKey}`,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: `${roleKey}@mawall.invalid`,
    name: roleKey,
    authVersion: 1,
    operationalView: roleKey === 'street_vendor' ? 'STREET' : 'FULL',
    roles: [roleKey],
    permissions,
  };
}

function payloadOf(authUser: AuthUser): JwtPayload {
  return {
    sub: authUser.id,
    tenantId: authUser.tenantId,
    branchId: authUser.branchId,
    email: authUser.email,
    authVersion: authUser.authVersion,
  };
}

/**
 * O `PermissionGuard` só consulta o banco quando a requisição chega SEM
 * `authUser` — aqui ela sempre chega com. O stub existe para provar isso: se
 * alguém mudar o guard para reler o usuário, o teste explode em vez de
 * silenciosamente julgar outro ator.
 */
function usersServiceStub() {
  return {
    findAuthUserById: () => {
      throw new Error(
        'PermissionGuard não deveria reler o usuário quando request.authUser existe',
      );
    },
  } as never;
}
