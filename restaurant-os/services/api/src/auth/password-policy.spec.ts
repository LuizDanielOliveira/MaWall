import {
  hasPrivilegedPermission,
  isPrivilegedProfile,
  isPrivilegedRoleKey,
  MIN_PRIVILEGED_SCORE,
  PRIVILEGED_PERMISSION_KEYS,
  PRIVILEGED_COMFORT_LENGTH,
  PRIVILEGED_MIN_WORDS,
  PRIVILEGED_PASSWORD_CODE,
  PRIVILEGED_PASSWORD_REQUIREMENTS,
  privilegedPasswordIssue,
  privilegedPasswordVerdict,
} from './password-policy';

describe('password-policy', () => {
  describe('isPrivilegedRoleKey', () => {
    it('marca owner/admin/manager como privilegiados', () => {
      expect(isPrivilegedRoleKey('owner')).toBe(true);
      expect(isPrivilegedRoleKey('admin')).toBe(true);
      expect(isPrivilegedRoleKey('manager')).toBe(true);
    });

    it('não marca cargos operacionais', () => {
      expect(isPrivilegedRoleKey('waiter')).toBe(false);
      expect(isPrivilegedRoleKey('kitchen')).toBe(false);
      expect(isPrivilegedRoleKey('cashier')).toBe(false);
    });
  });

  /**
   * AUTH-03 (02/09/2026): a chave do cargo era a unica porta. Um cargo criado
   * pelo cliente ("lider-de-loja") com `user.manage` nunca era privilegiado.
   * A decisao passa a ser por PERMISSAO efetiva; a chave continua valendo
   * como piso (uniao), nunca como teto.
   */
  describe('hasPrivilegedPermission / isPrivilegedProfile', () => {
    it('gerir gente, dinheiro e configuracao e privilegiado por permissao', () => {
      for (const key of [
        'user.manage',
        'role.manage',
        'tenant.manage',
        'settings.manage',
        'cash_register.adjust',
      ]) {
        expect(PRIVILEGED_PERMISSION_KEYS).toContain(key);
        expect(hasPrivilegedPermission(['system.access', key])).toBe(true);
      }
    });

    it('operar salao, cozinha ou gaveta nao e', () => {
      expect(
        hasPrivilegedPermission([
          'system.access',
          'order.create',
          'bill.close',
          'bill.payment.register',
          'cash_register.manage',
          'cash_register.withdraw',
        ]),
      ).toBe(false);
      expect(hasPrivilegedPermission([])).toBe(false);
    });

    it('o perfil e privilegiado pela chave OU pelas permissoes', () => {
      expect(
        isPrivilegedProfile({
          roleKeys: ['lider-de-loja'],
          permissionKeys: ['user.manage'],
        }),
      ).toBe(true);
      expect(
        isPrivilegedProfile({ roleKeys: ['manager'], permissionKeys: [] }),
      ).toBe(true);
      expect(
        isPrivilegedProfile({
          roleKeys: ['waiter'],
          permissionKeys: ['order.create'],
        }),
      ).toBe(false);
    });
  });

  describe('privilegedPasswordIssue', () => {
    it('rejeita senhas comuns/curtas', () => {
      expect(privilegedPasswordIssue('admin123')).not.toBeNull();
      expect(privilegedPasswordIssue('password')).not.toBeNull();
      expect(privilegedPasswordIssue('12345678')).not.toBeNull();
      expect(privilegedPasswordIssue('qwerty123')).not.toBeNull();
    });

    it('rejeita senha derivada do email/nome do usuário', () => {
      expect(
        privilegedPasswordIssue('luizdaniel2026', [
          'luizdaniel@restaurante.com',
          'Luiz Daniel',
        ]),
      ).not.toBeNull();
    });

    it('aceita frases longas não relacionadas', () => {
      expect(
        privilegedPasswordIssue('tulipa-vapor-89-canoa', ['dono@demo.com']),
      ).toBeNull();
      expect(
        privilegedPasswordIssue('Correto Cavalo Bateria Grampo 7', []),
      ).toBeNull();
    });

    it('mensagem é pt-BR e cita conta privilegiada', () => {
      const issue = privilegedPasswordIssue('abc12345');
      expect(issue).toContain('conta privilegiada');
    });
  });

  /*
   * O 400 que o dono viu ao vivo dizia apenas "senha fraca". A tela prometia
   * "pelo menos 8 caracteres" e ele nao tinha como descobrir o que faltava:
   * duas tentativas, duas recusas. A mensagem agora carrega a nota apurada, o
   * minimo exigido e a lista executavel — e o veredito carrega um codigo de
   * maquina para a tela ligar os requisitos sem interpretar texto.
   */
  describe('privilegedPasswordVerdict', () => {
    it('diz a nota, o minimo e o que falta — nao apenas "senha fraca"', () => {
      const verdict = privilegedPasswordVerdict('admin123', [
        'dono@demo.com',
        'Dono Demo',
      ]);
      expect(verdict).not.toBeNull();
      expect(verdict?.code).toBe(PRIVILEGED_PASSWORD_CODE);
      expect(verdict?.minScore).toBe(MIN_PRIVILEGED_SCORE);
      expect(verdict?.score).toBeLessThan(MIN_PRIVILEGED_SCORE);
      expect(verdict?.message).toContain(`força ${verdict?.score} de 4`);
      expect(verdict?.message).toContain(`mínimo é ${MIN_PRIVILEGED_SCORE}`);
      expect(verdict?.requirements).toEqual([
        ...PRIVILEGED_PASSWORD_REQUIREMENTS,
      ]);
      // Os requisitos tambem viajam DENTRO da frase: quem chama por curl (ou
      // por um cliente que so mostra `message`) recebe a mesma verdade.
      for (const requirement of PRIVILEGED_PASSWORD_REQUIREMENTS) {
        expect(verdict?.message).toContain(requirement);
      }
    });

    it('publica os numeros que a tela de ativacao repete', () => {
      expect(PRIVILEGED_MIN_WORDS).toBe(4);
      expect(PRIVILEGED_COMFORT_LENGTH).toBe(14);
      const [phrase] = PRIVILEGED_PASSWORD_REQUIREMENTS;
      expect(phrase).toContain(String(PRIVILEGED_MIN_WORDS));
      expect(phrase).toContain(String(PRIVILEGED_COMFORT_LENGTH));
    });

    it('senha aceitavel nao gera veredito', () => {
      expect(
        privilegedPasswordVerdict('tulipa-vapor-89-canoa', ['dono@demo.com']),
      ).toBeNull();
    });
  });
});
