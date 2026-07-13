/**
 * Associação observacional (uplift) — núcleo PURO. O bandit mede a taxa de
 * sucesso BRUTA por tipo×contexto, mas isso é confundido pelo contexto: uma
 * recomendação pode "acertar" 92% só porque aquele momento resolve sozinho.
 *
 * O uplift compara a resolução quando a recomendação foi ACEITA
 * (tratado) vs quando NÃO foi (controle). A diferença é o efeito OBSERVADO de
 * agir sobre a sugestão. Como o gestor escolhe o que aceitar, existem vieses de
 * seleção e confundimento: isto é associação observada, não prova causal. O
 * indicador só é exibido após atingir a amostra mínima nos dois grupos.
 */

export const OBSERVATIONAL_MIN_GROUP = 3;

export interface ObservationalOutcome {
  kind: string;
  bucket: string;
  acted: boolean; // a recomendação foi aceita/aplicada
  resolved: boolean; // a situação resolveu no mundo (desfecho observado)
}

export interface ObservedAssociationArm {
  key: string; // kind::bucket
  kind: string;
  bucket: string;
  treated: number;
  treatedResolved: number;
  treatedRate: number; // P(resolveu | aceitou)
  control: number;
  controlResolved: number;
  controlRate: number; // P(resolveu | não aceitou)
  upliftPp: number; // (treatedRate - controlRate) × 100, em pontos percentuais
  sample: number;
  confident: boolean; // amostra mínima nos DOIS grupos
}

function rate(resolved: number, total: number): number {
  return total > 0 ? resolved / total : 0;
}

/**
 * Estima a diferença observada por (tipo × contexto). Puro e determinístico.
 * Ordena grupos com amostra mínima pela maior diferença; amostras fracas depois.
 */
export function computeObservedAssociation(
  observations: ObservationalOutcome[],
  minGroup: number = OBSERVATIONAL_MIN_GROUP,
): ObservedAssociationArm[] {
  const groups = new Map<string, ObservationalOutcome[]>();
  for (const o of observations) {
    const key = `${o.kind}::${o.bucket}`;
    const list = groups.get(key) ?? [];
    list.push(o);
    groups.set(key, list);
  }

  const arms: ObservedAssociationArm[] = [];
  for (const [key, list] of groups) {
    const [kind, bucket] = key.split('::');
    const treatedList = list.filter((o) => o.acted);
    const controlList = list.filter((o) => !o.acted);
    const treated = treatedList.length;
    const control = controlList.length;
    const treatedResolved = treatedList.filter((o) => o.resolved).length;
    const controlResolved = controlList.filter((o) => o.resolved).length;
    const treatedRate = rate(treatedResolved, treated);
    const controlRate = rate(controlResolved, control);
    arms.push({
      key,
      kind: kind ?? key,
      bucket: bucket ?? '',
      treated,
      treatedResolved,
      treatedRate: Math.round(treatedRate * 100) / 100,
      control,
      controlResolved,
      controlRate: Math.round(controlRate * 100) / 100,
      upliftPp: Math.round((treatedRate - controlRate) * 100),
      sample: list.length,
      confident: treated >= minGroup && control >= minGroup,
    });
  }

  return arms.sort((a, b) => {
    if (a.confident !== b.confident) return a.confident ? -1 : 1;
    return b.upliftPp - a.upliftPp || b.sample - a.sample;
  });
}
