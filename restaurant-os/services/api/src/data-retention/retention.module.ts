import { Module } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { RetentionMonitor } from './retention.monitor';
import { RetentionService } from './retention.service';

/**
 * O MODULO QUE NAO EXISTIA.
 *
 * `RetentionService` estava completo — politica versionada, arquivo cifrado,
 * legal hold, lock por tenant, confirmacao exata por escopo — e nao aparecia em
 * modulo nenhum do Nest. Ele so era construido a mao pelo CLI. Na pratica, o
 * TTL de dado pessoal deste sistema dependia de alguem lembrar de rodar um
 * comando, e um prazo de guarda que depende de alguem lembrar nao e um prazo de
 * guarda.
 *
 * POR QUE `useFactory` E NAO A CLASSE DIRETO.
 *
 * `RetentionService` recebe o relogio no segundo parametro, com valor padrao
 * em TypeScript (`clock: () => Date = () => new Date()`). Valor padrao NAO e
 * uma dependencia opcional para o Nest: o container le os metadados de tipo,
 * ve `Function` no indice 1 e recusa a montar o grafo — sem provider algum
 * chamado `Function`, o boot inteiro morre.
 *
 * Isto foi medido, e nao deduzido: registrar `RetentionService` como classe
 * derrubou `grafo-de-injecao.spec.ts` com
 * `Nest can't resolve dependencies of the RetentionService (PrismaService, ?)`.
 * Sem esse spec o mesmo erro chegaria em producao do jeito que ja chegou uma
 * vez — `node dist/main` saindo com codigo 1, mudo, em cinco servicos de uma
 * vez, porque a falha acontece ANTES de existir logger.
 *
 * A fabrica torna a escolha do relogio explicita, que e onde ela deve estar:
 * producao usa o relogio de parede, e um spec que precise de tempo fixo
 * constroi a classe a mao, como ja faz.
 */
@Module({
  providers: [
    {
      provide: RetentionService,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) =>
        new RetentionService(prisma, () => new Date()),
    },
    RetentionMonitor,
  ],
  exports: [RetentionService],
})
export class RetentionModule {}
