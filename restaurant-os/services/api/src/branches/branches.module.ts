import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { BranchesController } from './branches.controller';
import { BranchesService } from './branches.service';

// SEM `JwtModule.register({})` aqui — ver `jwt.constants.ts` e `users.module.ts`.
@Module({
  imports: [UsersModule],
  controllers: [BranchesController],
  providers: [BranchesService],
})
export class BranchesModule {}
