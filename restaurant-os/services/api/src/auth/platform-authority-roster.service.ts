import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  superAdminRosterCensus,
  type SuperAdminRosterCensus,
} from './super-admin';

/**
 * O RETRATO DA AUTORIDADE MAIS ALTA, LIDO EM VOZ ALTA A CADA BOOT.
 *
 * POR QUE ISTO PRECISA EXISTIR. `super-admin.ts` passou a saber vencer uma
 * concessao, mas prazo que vence em silencio nao vale nada: no dia em que a
 * data passa, as rotas de plataforma simplesmente comecam a responder 403 e
 * ninguem liga uma coisa a outra. O operador vai procurar o defeito no token,
 * no guard e no deploy — nos tres lugares errados — porque a unica causa
 * possivel nao esta escrita em lugar nenhum.
 *
 * Entao o vencimento e ANUNCIADO ANTES de acontecer. Este servico le a lista a
 * cada inicializacao e diz, em numeros, o que ela contem: quantas concessoes
 * perpetuas, quantas com prazo, quantas ja vencidas, quantas prestes a vencer e
 * quantas com prazo ilegivel. Como o servico reinicia a cada deploy, e como
 * deploy aqui e frequente, isso da varias janelas de aviso antes de qualquer
 * data chegar.
 *
 * O QUE ELE NUNCA FAZ. Nao decide nada. Nao bloqueia o boot. Nao consulta banco
 * nem rede. Um retrato que pudesse derrubar a API seria exatamente a parede que
 * o desenho inteiro existe para nao construir — se este arquivo lancasse, uma
 * lista com um prazo mal digitado impediria a API de subir, e o dono ficaria
 * sem plataforma por causa do mecanismo que deveria protege-la.
 *
 * NUNCA IMPRIME ENDERECO. A prova de que a autoridade existe e um NUMERO. Log
 * de boot vai para o agregador, e o e-mail de quem comanda a plataforma nao e
 * coisa que se deixa cair la — `superAdminRosterCensus` devolve so contagens
 * justamente para tornar o vazamento impossivel por construcao, e nao por
 * disciplina de quem escreve o log.
 */
@Injectable()
export class PlatformAuthorityRosterService implements OnModuleInit {
  private readonly logger = new Logger(PlatformAuthorityRosterService.name);

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    this.announce();
  }

  /** Censo atual da lista. Sincrono e sem E/S, como a decisao que ele descreve. */
  census(now: Date = new Date()): SuperAdminRosterCensus {
    return superAdminRosterCensus(
      this.config.get<string>('SUPER_ADMIN_EMAILS'),
      now,
      this.warningWindowMs(),
    );
  }

  /**
   * Escreve o retrato no log, com a severidade que cada achado merece.
   *
   * Devolve o censo para que um teste possa afirmar o retrato sem depender do
   * formato do texto — asserir sobre string de log e prova fragil, que quebra
   * quando alguem melhora a frase e passa quando o numero esta errado.
   */
  announce(now: Date = new Date()): SuperAdminRosterCensus {
    const census = this.census(now);

    this.logger.log(
      `Autoridade de plataforma: ${census.total} concessao(oes) — ` +
        `${census.perpetual} sem prazo, ${census.active} com prazo vigente, ` +
        `${census.expired} vencida(s).`,
    );

    /*
     * LISTA VAZIA E AVISO, NAO ERRO. Pode ser configuracao faltando num
     * ambiente novo (o caso comum) ou a plataforma tendo ficado sem dono (o
     * caso grave), e daqui nao da para distinguir os dois. O que nao pode e
     * passar despercebido: sem ninguem na lista, as rotas de /platform
     * respondem 403 para todo mundo, e nada mais no sistema diz por que.
     */
    if (census.total === 0) {
      this.logger.warn(
        'SUPER_ADMIN_EMAILS esta vazia: NINGUEM pode operar as rotas de ' +
          'plataforma. Se o ambiente nao for de teste, isto e um incidente.',
      );
    }

    if (census.malformed > 0) {
      this.logger.warn(
        `${census.malformed} concessao(oes) com prazo ILEGIVEL. Elas valem ` +
          'como PERPETUAS de proposito (falhar fechado trancaria o dono para ' +
          'fora por um erro de digitacao), entao o limite que alguem quis ' +
          'aplicar NAO esta valendo. Corrija a data em SUPER_ADMIN_EMAILS.',
      );
    }

    if (census.expiringSoon > 0) {
      this.logger.warn(
        `${census.expiringSoon} concessao(oes) vencem nos proximos ` +
          `${this.warningWindowDays()} dia(s). Quando vencerem, as rotas de ` +
          'plataforma passam a responder 403 para elas — renove a data ou ' +
          'deixe vencer de proposito, mas decida antes.',
      );
    }

    if (census.expired > 0) {
      this.logger.warn(
        `${census.expired} concessao(oes) JA vencida(s) continuam escritas em ` +
          'SUPER_ADMIN_EMAILS. Elas nao concedem mais nada; remova-as para ' +
          'que a lista volte a dizer a verdade sobre quem tem poder.',
      );
    }

    return census;
  }

  /**
   * Janela de aviso, em dias. Quatorze por padrao: tempo de sobra para renovar
   * sem pressa, e curto o bastante para o aviso ainda significar alguma coisa.
   *
   * O `Number(...)` NAO E DECORATIVO. `SUPER_ADMIN_EXPIRY_WARNING_DAYS` nao
   * esta declarada em `env.schema.ts`, e `validateEnv` devolve `parsed.data` de
   * um objeto zod — que ESTRIPA as chaves nao declaradas. A variavel so chega
   * aqui pelo caminho de fallback do `ConfigService` (`skipProcessEnv` e
   * `false` por padrao no @nestjs/config 4), e esse caminho entrega o valor
   * CRU de `process.env`, ou seja, uma STRING.
   *
   * Sem a conversao, `Number.isFinite('30')` e `false` e todo valor que alguem
   * configurasse cairia no padrao de 14 — a janela pareceria ajustavel e nao
   * seria, com o log dizendo "14 dias" enquanto o painel diz 30. O tipo
   * `get<number>` e uma afirmacao de quem escreve, nao uma conversao: ele
   * mente sem que nada fique vermelho.
   */
  private warningWindowDays(): number {
    const configured = Number(
      this.config.get<string | number>('SUPER_ADMIN_EXPIRY_WARNING_DAYS', 14),
    );
    return Number.isFinite(configured) && configured > 0 ? configured : 14;
  }

  private warningWindowMs(): number {
    return this.warningWindowDays() * 24 * 60 * 60 * 1000;
  }
}
