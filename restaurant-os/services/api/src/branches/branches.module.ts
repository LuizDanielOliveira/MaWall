import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '../users/users.module';
import { BranchesController } from './branches.controller';
import { BranchesService } from './branches.service';

@Module({
  imports: [JwtModule.register({}), UsersModule],
  controllers: [BranchesController],
  providers: [BranchesService],
})
export class BranchesModule {}
