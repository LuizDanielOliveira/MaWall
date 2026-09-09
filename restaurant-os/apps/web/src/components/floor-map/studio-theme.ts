import studioMaterialTokens from './studio-materials/theme.json';
import { useEffect, useMemo, useState } from 'react';
import { useTheme } from '../../design-system/v2/theme';

/**
 * O SALAO 3D TEM DOIS HORARIOS, NAO DUAS PALETAS.
 *
 * Claro e "salao de dia": a janela manda, o chao aparece no material que o dono
 * escolheu, a sombra e curta. Escuro e "salao em servico": o ambiente cai, as
 * pendentes viram a fonte principal e CADA MESA OCUPADA acende uma poca de luz
 * quente no chao. Mesa livre nao acende. Ocupacao vira luz — le-se do outro
 * lado do balcao sem contar cadeira, o mesmo principio do pavio da Cozinha.
 *
 * POR QUE MULTIPLICADOR E NAO UMA SEGUNDA PALETA. Uma paleta escura paralela
 * seria trinta hex novos para manter em sincronia com a folha e uma segunda
 * verdade sobre a cor de cada movel. Aqui o tema so mexe em QUANTA LUZ existe:
 * as cores dos materiais continuam sendo as do documento do dono, e o escuro
 * aparece porque a sala esta escura, nao porque alguem repintou a mesa.
 *
 * A UNICA COR QUE O TEMA TRAZ e a da poca, e ela vem da folha: o design system
 * ja troca `--ros-brand-action` de #c63817 (claro) para #ff6b4a (escuro). Ler
 * na TROCA DE TEMA — evento raro — e barato; ler no laco de quadros forcaria o
 * navegador a resolver estilo a 60 Hz. Mesma disciplina de `canvas-palette.ts`.
 *
 * A CONTAGEM DE LUZES NAO MUDA ENTRE OS TEMAS. Acender uma luz por mesa ocupada
 * recompilaria todo material da cena a cada mesa que enche ou esvazia, e um
 * salao de trinta mesas estouraria o limite de uniforms. A poca e geometria:
 * um plano com o degrade radial ja compartilhado, em blending aditivo. Custo
 * fixo, uma malha por mesa ocupada, zero recompilacao de shader.
 */
export type StudioThemeName = 'light' | 'dark';

export type StudioTheme = {
  name: StudioThemeName;
  /** Multiplicadores sobre o brilho escolhido no documento do salao. */
  ambient: number;
  hemisphere: number;
  key: number;
  fill: number;
  pendant: number;
  /** Alcance das pendentes, em metros: no escuro elas precisam chegar a mesa. */
  pendantDistance: number;
  /** Reflexo do estudio e exposicao do tone mapping. */
  environmentIntensity: number;
  exposure: number;
  /** Opacidade base da poca sob mesa ocupada. Zero no claro: de dia nao ha poca. */
  occupancyGlow: number;
  /** Cor da poca, lida da folha na troca de tema. */
  glowColor: string;
};

type StudioThemeLight = Omit<StudioTheme, 'name' | 'glowColor'>;

const SETTINGS: Record<StudioThemeName, StudioThemeLight> = {
  light: {
    ambient: 1, hemisphere: 1, key: 1, fill: 1, pendant: 1, pendantDistance: 5,
    environmentIntensity: .72, exposure: 1, occupancyGlow: 0,
  },
  dark: {
    ambient: .5, hemisphere: .4, key: .3, fill: .46, pendant: 2.2, pendantDistance: 7,
    environmentIntensity: .24, exposure: .84, occupancyGlow: .55,
  },
};

/** Aceita hex, rgb() e hsl(): o que o `Color` do three sabe ler de uma folha. */
const READABLE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\()/i;

export function readStudioGlowColor(): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return studioMaterialTokens.glowFallback;
  const value = window.getComputedStyle(document.documentElement).getPropertyValue('--ros-brand-action').trim();
  return READABLE_COLOR.test(value) ? value : studioMaterialTokens.glowFallback;
}

export function studioTheme(name: StudioThemeName, glowColor = studioMaterialTokens.glowFallback): StudioTheme {
  return { name, glowColor, ...SETTINGS[name] };
}

/** O tema do sistema aplicado ao salao. Nao recria o renderer: so muda numeros. */
export function useStudioTheme(): StudioTheme {
  const { resolved } = useTheme();
  const [glowColor, setGlowColor] = useState(readStudioGlowColor);
  useEffect(() => { setGlowColor(readStudioGlowColor()); }, [resolved]);
  return useMemo(() => studioTheme(resolved, glowColor), [resolved, glowColor]);
}
