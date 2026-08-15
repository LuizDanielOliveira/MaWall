import { OperationalView } from '@prisma/client';
import {
  ArrayNotEmpty,
  IsArray,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  roleIds!: string[];
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  /**
   * Recorte do produto que este usuario enxerga. Fica no MESMO endpoint que ja
   * edita o usuario (`PATCH /users/:id`), protegido por `user.manage` e pelo
   * StepUpGuard — ligar ou desligar uma visao e mudanca de superficie e merece
   * a mesma cerimonia de trocar cargo, nao um atalho sem segundo fator.
   *
   * `@IsEnum` fecha a porta para valor arbitrario: com `forbidNonWhitelisted`
   * ativo no app, qualquer string fora de FULL/STREET reprova em 400 antes de
   * chegar ao banco.
   */
  @IsOptional()
  @IsEnum(OperationalView)
  operationalView?: OperationalView;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  newPassword!: string;
}

export class SetUserRolesDto {
  /**
   * `@ArrayNotEmpty` espelha o `CreateUserDto` (linha 27-30): nascer sem cargo
   * ja era proibido, mas SALVAR ate zerar nao era. Sem esta linha, desmarcar
   * todos os cargos na tela gravava um usuario com nenhum `UserRole` — que
   * continua entrando (o login so olha `status = ACTIVE`) e nao alcanca secao
   * nenhuma. Preso por dentro, e sem nada ter avisado o admin.
   *
   * Isto e defesa em profundidade, NAO a regra: fecha em 400 antes de abrir
   * transacao para quem entra por HTTP. A invariante que vale para TODO
   * chamador — seed, job, provisionamento de conta nova — mora no servico
   * (`UsersService.setRoles`), porque nenhum deles encosta neste DTO.
   */
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  roleIds!: string[];
}
