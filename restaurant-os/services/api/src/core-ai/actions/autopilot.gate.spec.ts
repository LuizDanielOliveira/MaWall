import { ACTION_CATALOG, type ActionKey } from './action.service';
import {
  AUTOPILOT_MIN_MANUAL,
  isAutopilotGloballyEnabled,
} from './autopilot.service';

/**
 * O gate do autopilot é a regra de segurança central do Degrau 2:
 * uma ação só fica ELEGÍVEL depois de N aplicações manuais.
 * Testamos a regra pura (a service faz I/O; a decisão é isto).
 */
function isEligible(manualApplied: number): boolean {
  return manualApplied >= AUTOPILOT_MIN_MANUAL;
}

/** Espelha getGovernance: enabled = config ligado E elegível. */
function effectiveEnabled(configOn: boolean, manualApplied: number): boolean {
  return configOn && isEligible(manualApplied);
}

describe('autopilot gate (Degrau 2 — segurança)', () => {
  it('fica desligado por padrão e só aceita opt-in explícito', () => {
    expect(isAutopilotGloballyEnabled(undefined)).toBe(false);
    expect(isAutopilotGloballyEnabled('')).toBe(false);
    expect(isAutopilotGloballyEnabled('false')).toBe(false);
    expect(isAutopilotGloballyEnabled('1')).toBe(false);
    expect(isAutopilotGloballyEnabled('yes')).toBe(false);
    expect(isAutopilotGloballyEnabled('true')).toBe(true);
    expect(isAutopilotGloballyEnabled(' TRUE ')).toBe(true);
  });

  it('não é elegível antes do mínimo de aplicações manuais', () => {
    expect(isEligible(0)).toBe(false);
    expect(isEligible(AUTOPILOT_MIN_MANUAL - 1)).toBe(false);
    expect(isEligible(AUTOPILOT_MIN_MANUAL)).toBe(true);
  });

  it('ligar no config NÃO basta: sem elegibilidade, fica desligado de fato', () => {
    expect(effectiveEnabled(true, 2)).toBe(false); // operador ligou cedo demais
    expect(effectiveEnabled(true, AUTOPILOT_MIN_MANUAL)).toBe(true);
    expect(effectiveEnabled(false, 99)).toBe(false); // elegível mas não ligado
  });

  it('o catálogo do autopilot é o MESMO catálogo fechado de ações (sem financeiro)', () => {
    const keys = Object.keys(ACTION_CATALOG) as ActionKey[];
    expect(keys.length).toBeGreaterThan(0);
    const allowed = /^(table|kitchen|menu|inventory)\./;
    for (const key of keys) {
      expect(key).toMatch(allowed);
      expect(key).not.toContain('payment.register');
      expect(key).not.toContain('cash');
    }
  });
});
