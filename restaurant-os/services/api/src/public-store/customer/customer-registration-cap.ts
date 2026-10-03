import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QuoteQuotaStore } from '../../common/quota-window.store';
import { PublicStorefrontSignalsService } from '../../observability/public-storefront-signals.service';
import { QUOTE_QUOTA_STORE } from '../quote-quota.service';

/**
 * O TETO DE CADASTRO POR FILIAL, NUM LUGAR SO (decisao D4 do dono; correcao M1
 * da revisao de seguranca da R1+R2, 02/10/2026).
 *
 * O QUE ERA. O cadastro reservava a vaga da filial ANTES de conferir nome,
 * e-mail e aviso de privacidade, e antes de saber se o telefone ja tinha conta
 * (o P2002 cai dentro da transacao). Quem pagava o captcha esgotava a cota da
 * loja com cadastros que nunca existiram — e o painel mostrava "N cadastros"
 * que ninguem fez. Pior: com "exigir conta" valendo (D3, todo pedido), a loja
 * parava de receber pedido de cliente novo pela hora inteira, repetivel a cada
 * hora, contra a regra que a propria R1 implementou no X8 ("a loja nunca cai
 * para zero pedidos").
 *
 * O QUE E AGORA, em tres partes:
 *
 *   1. o cadastro so CONSULTA o teto antes (`assertOpen`, uma leitura) e so
 *      CONTA a vaga depois do commit (`countCommitted`). Cadastro que falha na
 *      validacao, no captcha ou no telefone repetido nao gasta nada. A corrida
 *      de poucos (dois cadastros simultaneos na borda do teto passam os dois)
 *      e o preco aceito: o teto e um freio de enxurrada, nao uma contagem
 *      fiscal — e a reserva atomica antes do commit era justamente o furo;
 *   2. o envio do pedido e a vitrine perguntam `state()`: com o teto
 *      recusando (ou o contador fora do ar, quando o proprio cadastro fecha),
 *      "exigir conta" deixa de valer — motivo `REGISTRATION_CAPPED` em
 *      `store-account-requirement.ts`, o mesmo desenho do `LOGIN_UNAVAILABLE`
 *      — e o pedido entra como visitante, com o alerta aceso;
 *   3. o alerta CRITICAL diz ao dono a alavanca que ele tem (desligar "Exigir
 *      conta") em vez de so "avise o suporte".
 *
 * A chave e a janela sao as MESMAS de antes da correcao: um deploy no meio da
 * hora continua contando os cadastros que a versao anterior reservou.
 */
export const CUSTOMER_REGISTRATION_WINDOW_MS = 3_600_000;
export const DEFAULT_REGISTRATION_ALERT_PER_HOUR = 30;
export const DEFAULT_REGISTRATION_MAX_PER_HOUR = 120;
export const CUSTOMER_REGISTRATION_BRANCH_LIMIT =
  'CUSTOMER_REGISTRATION_BRANCH_LIMIT';

/** `OPEN` aceita cadastro; `CAPPED` chegou ao teto; `DEGRADED` sem contador compartilhado. */
export type RegistrationCapState = 'OPEN' | 'CAPPED' | 'DEGRADED';

type BranchScope = { tenantId: string; branchId: string };

export const registrationCapKey = (scope: BranchScope) =>
  `closed:customer-register-branch:${scope.tenantId}:${scope.branchId}`;

@Injectable()
export class CustomerRegistrationCapService {
  constructor(
    @Inject(QUOTE_QUOTA_STORE) private readonly quota: QuoteQuotaStore,
    private readonly config: ConfigService,
    @Optional() private readonly signals?: PublicStorefrontSignalsService,
  ) {}

  /** O teto e o patamar de aviso da hora, das envs (lixo ou zero caem no padrao). */
  limits(): { max: number; alert: number } {
    const max = positiveInt(
      this.config.get<string | number>(
        'CUSTOMER_REGISTRATION_BRANCH_MAX_PER_HOUR',
      ),
      DEFAULT_REGISTRATION_MAX_PER_HOUR,
    );
    const alert = Math.min(
      max,
      positiveInt(
        this.config.get<string | number>(
          'CUSTOMER_REGISTRATION_BRANCH_ALERT_PER_HOUR',
        ),
        DEFAULT_REGISTRATION_ALERT_PER_HOUR,
      ),
    );
    return { max, alert };
  }

  /**
   * O teto esta deixando cadastrar AGORA? So leitura (`peek`), nunca soma.
   * Quem pergunta: o envio do pedido, a vitrine e o painel — os tres precisam
   * da mesma resposta para "exigir conta" valer ou nao em todos.
   */
  async state(scope: BranchScope): Promise<RegistrationCapState> {
    try {
      const snapshot = await this.quota.peek(registrationCapKey(scope));
      if (snapshot.degraded) return 'DEGRADED';
      return snapshot.used >= this.limits().max ? 'CAPPED' : 'OPEN';
    } catch {
      // Ler o contador nunca derruba um pedido: sem resposta, o cadastro
      // tambem fecharia (falha fechada do `reserve`), entao "exigir conta" nao
      // pode valer — a leitura conservadora para a VENDA e "nao da para
      // cadastrar".
      return 'DEGRADED';
    }
  }

  /**
   * ANTES do cadastro: recusa se o teto ja fechou (429 com a espera real) e
   * fecha com o contador fora do ar, como os tetos irmaos por IP e telefone.
   */
  async assertOpen(scope: BranchScope): Promise<void> {
    const snapshot = await this.quota.peek(registrationCapKey(scope));
    if (snapshot.degraded)
      throw new ServiceUnavailableException({
        code: 'CUSTOMER_AUTH_UNAVAILABLE',
        message: 'Nao foi possivel entrar agora. Tente novamente.',
      });
    const { max } = this.limits();
    if (snapshot.used < max) return;
    this.signals?.customerRegistrationSurge(scope, {
      registrations: snapshot.used,
      limit: max,
      resetInMs: snapshot.resetInMs,
      refused: true,
    });
    throw new HttpException(
      {
        code: CUSTOMER_REGISTRATION_BRANCH_LIMIT,
        message:
          'Esta loja recebeu muitos cadastros na ultima hora. Tente de novo em alguns minutos.',
        retryAfterSeconds: Math.max(1, Math.ceil(snapshot.resetInMs / 1000)),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /**
   * DEPOIS do commit: conta o cadastro que existe de verdade e acende o aviso
   * no patamar. Nunca lanca — a conta ja foi criada, e um contador fora do ar
   * nao pode transformar um cadastro feito em erro na tela.
   */
  async countCommitted(scope: BranchScope): Promise<void> {
    try {
      const { max, alert } = this.limits();
      // `max + 1` como limite: a vaga ja foi ocupada no banco, a soma tem de
      // entrar mesmo na corrida que passou da borda — senao o proximo
      // `assertOpen` leria um numero menor que o real.
      const reservation = await this.quota.reserve(
        registrationCapKey(scope),
        max + 1,
        CUSTOMER_REGISTRATION_WINDOW_MS,
      );
      if (reservation.degraded) return;
      if (reservation.used >= alert) {
        this.signals?.customerRegistrationSurge(scope, {
          registrations: reservation.used,
          limit: max,
          resetInMs: reservation.resetInMs,
          refused: reservation.used >= max,
        });
      }
    } catch {
      /* contar o cadastro nunca desfaz o cadastro */
    }
  }
}

/** Inteiro positivo de configuracao; lixo ou zero caem no padrao. */
function positiveInt(raw: unknown, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 1 ? Math.trunc(value) : fallback;
}
