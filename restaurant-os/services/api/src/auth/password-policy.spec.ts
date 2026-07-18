import {
  isPrivilegedRoleKey,
  privilegedPasswordIssue,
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
});
