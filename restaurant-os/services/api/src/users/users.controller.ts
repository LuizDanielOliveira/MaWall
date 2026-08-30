import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { requireDirectAccountSession } from '../auth/effective-actor';
import {
  AnonymizeUserDto,
  CorrectOwnPersonalDataDto,
} from './dto/user-data-subject.dto';
import {
  CreateUserDto,
  ResetPasswordDto,
  SetUserRolesDto,
  UpdateUserDto,
} from './dto/user.dto';
import { UserDataSubjectService } from './user-data-subject.service';
import { UsersService } from './users.service';

@RequireTransactionalMutations('user')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly dataSubjectService: UserDataSubjectService,
  ) {}

  @RequirePermissions('system.access')
  @Get('me')
  me(@CurrentUser() user: JwtPayload) {
    return this.usersService.findAuthUserById(user.sub);
  }

  /*
   * ================================================================
   * DIREITOS DO TITULAR FUNCIONARIO (LGPD art. 18) — 30/08/2026
   * ================================================================
   *
   * Ate 29/08 este sistema tinha TRES rotas de direito do titular, e as tres
   * eram de `Customer`. O funcionario — cujo nome e e-mail o inventario declara
   * como dado pessoal (`subject: 'EMPLOYEE'`) — nao tinha nenhuma.
   *
   * AS DUAS PORTAS SAO DIFERENTES DE PROPOSITO, e a diferenca e a pergunta
   * central desta frente: um funcionario pedindo os PROPRIOS dados nao e a
   * mesma coisa que um gerente pedindo os de outro.
   *
   *   - As rotas `me/**` respondem ao TITULAR sobre si. Autoridade:
   *     `system.access`, o piso que todo cargo tem — exigir mais seria
   *     condicionar um direito a um privilegio. Nao ha id na URL: o alvo e
   *     sempre a propria sessao.
   *   - As rotas `:id/**` respondem ao ENCARREGADO sobre um terceiro.
   *     Autoridade: `user.manage`, e nao `user.view`, pelo mesmo argumento
   *     escrito em `customers.controller.ts` — `view` opera a lista na tela, a
   *     exportacao produz um documento que sai do sistema. Alem da permissao,
   *     o teto de privilegio (`assertCanManageUser`, no servico) impede que um
   *     gerente exporte ou anonimize o dono.
   *
   * A CORRECAO por terceiro ja existia e continua onde estava: `PATCH :id`.
   * O que faltava era a do proprio titular, e ela alcanca SO o nome — a razao
   * esta escrita em `user-data-subject.dto.ts`.
   */

  @RequirePermissions('system.access')
  @Get('me/personal-data')
  exportOwnPersonalData(@CurrentUser() user: JwtPayload) {
    return this.dataSubjectService.exportPersonalData(user, user.sub);
  }

  /**
   * Correcao do proprio nome (art. 18, III).
   *
   * `requireDirectAccountSession` porque numa sessao de suporte `sub` e o
   * funcionario e quem digita e o operador da plataforma: "corrigir o proprio
   * nome" ali seria um terceiro escrevendo o nome de alguem sob a identidade da
   * propria pessoa, e a trilha registraria o funcionario como autor.
   */
  @RequirePermissions('system.access')
  @Patch('me/personal-data')
  correctOwnPersonalData(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CorrectOwnPersonalDataDto,
  ) {
    requireDirectAccountSession(user);
    return this.dataSubjectService.correctOwnPersonalData(user, dto);
  }

  @RequirePermissions('user.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.usersService.findByTenant(user.tenantId);
  }

  @RequirePermissions('user.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.usersService.findOneDetail(user.tenantId, id);
  }

  /**
   * Acesso e portabilidade sobre OUTRA pessoa (art. 18, II e V).
   *
   * `user.manage` e nao `user.view`, e a leitura e AUDITADA — ate 29/08 havia
   * UMA leitura auditada no servidor inteiro (`customer.personal_data.exported`).
   * Esta e da mesma familia: o que protege quem e exportado nao e limitar quem
   * exporta, e poder dizer depois o que saiu, quando e por ordem de quem.
   */
  @RequirePermissions('user.manage')
  @Get(':id/personal-data')
  exportPersonalData(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.dataSubjectService.exportPersonalData(user, id);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateUserDto) {
    return this.usersService.create(user, dto);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.usersService.update(user, id, dto);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id/activate')
  activate(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.usersService.setStatus(user, id, UserStatus.ACTIVE);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id/deactivate')
  deactivate(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.usersService.setStatus(user, id, UserStatus.INACTIVE);
  }

  /**
   * BLOQUEIA o acesso, que e diferente de desativar.
   *
   * `UserStatus.BLOCKED` existia no schema desde sempre, a tela ja desenhava a
   * pilula "Bloqueado", e NENHUMA rota escrevia esse valor — era promessa que o
   * banco guardava e o sistema nunca cumpria. O dono pediu "liberar, ativar,
   * bloquear"; faltava justamente o terceiro.
   *
   * A DIFERENCA PARA `deactivate` e de intencao, e ela importa na leitura da
   * lista: INACTIVE e administrativo e rotineiro (nao trabalha mais aqui, esta
   * de licenca); BLOCKED e uma suspensao deliberada, normalmente por seguranca.
   * Para o login os dois barram igual — quem nao esta ACTIVE nao entra. O que
   * muda e o que a lista conta a quem olha depois, e isso e metade do valor de
   * uma trilha de auditoria.
   *
   * Voltar de BLOCKED usa a mesma rota de ativar: reduzir acesso deve ser
   * barato, devolver acesso deve ser deliberado.
   */
  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id/block')
  block(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.usersService.setStatus(user, id, UserStatus.BLOCKED);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Patch(':id/password')
  resetPassword(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
  ) {
    return this.usersService.setPassword(user, id, dto);
  }

  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Put(':id/roles')
  setRoles(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SetUserRolesDto,
  ) {
    return this.usersService.setRoles(user, id, dto);
  }

  /**
   * DERRUBA AS SESSOES sem desativar a conta.
   *
   * Desativar ja derrubava tudo — mas desativar tira a pessoa do ar. Faltava o
   * gesto do meio, que e o mais comum na vida real: o celular do garcom sumiu, o
   * gerente esqueceu a conta aberta no computador do salao, alguem emprestou o
   * login. Nesses casos o dono quer cortar as sessoes AGORA e deixar a pessoa
   * entrar de novo com a mesma senha, sem virar um incidente de RH.
   *
   * Nao exige step-up: e uma acao RESTRITIVA. Exigir segundo fator para reduzir
   * acesso e o tipo de atrito que faz o dono desistir e simplesmente nao cortar.
   */
  @RequirePermissions('user.manage')
  @Post(':id/revoke-sessions')
  @HttpCode(HttpStatus.OK)
  revokeSessions(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    requireDirectAccountSession(user);
    return this.usersService.revokeSessions(user, id);
  }

  /**
   * ELIMINACAO (art. 18, VI) — que para um funcionario e ANONIMIZACAO.
   *
   * O CAMINHO E `:id/personal-data` E NAO `:id` DE PROPOSITO. `DELETE /users/:id`
   * prometeria que a linha some, e ela nao some: `AuditLog.userId` aponta para
   * ela e apagar destruiria a autoria de todo movimento de dinheiro registrado
   * por essa pessoa. O que e eliminado e o DADO PESSOAL; o identificador
   * permanece, sem ninguem atras dele. A URL diz exatamente isso.
   *
   * `@Delete` com corpo, como no irmao de `Customer` e pela mesma razao: a
   * confirmacao digitada e o motivo do pedido precisam viajar com a requisicao,
   * e coloca-los na query string escreveria o nome do titular na URL — ou seja,
   * no log de acesso de todo proxy do caminho, exatamente no pedido cujo
   * proposito e fazer esse nome sumir.
   *
   * `StepUpGuard` porque a operacao e irreversivel e tira alguem do ar; e
   * `requireDirectAccountSession` porque uma sessao de suporte nao anonimiza
   * funcionario de cliente — se o operador da plataforma precisa fazer isso, o
   * caminho e a escada de encerramento da conta, que tem previa e degraus.
   *
   * O recibo de idempotencia vem do `@RequireTransactionalMutations('user')` da
   * classe e aqui nao e cerimonia: sem ele, a retentativa de uma requisicao
   * cuja resposta se perdeu na rede encontraria a confirmacao ja sem par (o
   * nome virou marcador) e responderia 400 para quem so viu a conexao cair.
   */
  @RequirePermissions('user.manage')
  @UseGuards(StepUpGuard)
  @Delete(':id/personal-data')
  anonymizePersonalData(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AnonymizeUserDto,
  ) {
    requireDirectAccountSession(user);
    return this.dataSubjectService.anonymize(user, id, dto);
  }
}
