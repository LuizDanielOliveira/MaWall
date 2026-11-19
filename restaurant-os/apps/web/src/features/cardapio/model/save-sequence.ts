import type { Product } from "../../../lib/api";

/*
 * A ORDEM DE GRAVACAO da pagina do produto (o produto e os grupos ligados sao
 * duas rotas):
 * - produto novo: POST e depois PUT dos grupos (o PUT precisa do id);
 * - produto que fica com meio a meio LIGADO: PUT dos grupos primeiro e o
 *   PATCH depois, para o servidor nunca ver "meio a meio" sem o grupo de
 *   metades ligado;
 * - sem meio a meio: PATCH e depois PUT (desligar o meio a meio antes de
 *   tirar o grupo de metades).
 * Passo que nao precisa nao vai (grupos iguais, campos iguais). Falha no meio
 * diz qual passo faltou e o que ja foi gravado; o rascunho fica.
 * Comentario sem acento (catraca de i18n).
 */

export type SaveStepKind = "create" | "update" | "groups";

export function planSave(input: {
  productId: string | null;
  fieldsChanged: boolean;
  groupsChanged: boolean;
  halvesOn: boolean;
}): SaveStepKind[] {
  const { productId, fieldsChanged, groupsChanged, halvesOn } = input;
  if (!productId) return groupsChanged ? ["create", "groups"] : ["create"];
  const fields: SaveStepKind[] = fieldsChanged ? ["update"] : [];
  const groups: SaveStepKind[] = groupsChanged ? ["groups"] : [];
  return halvesOn ? [...groups, ...fields] : [...fields, ...groups];
}

export type SaveDeps = {
  create: () => Promise<Product>;
  update: (productId: string) => Promise<Product>;
  putGroups: (productId: string) => Promise<unknown>;
};

export type SaveResult =
  | { ok: true; product: Product | null; productId: string; done: SaveStepKind[] }
  | { ok: false; failed: SaveStepKind; done: SaveStepKind[]; product: Product | null; productId: string | null; error: unknown };

/** Roda os passos em ordem; para no primeiro que falhar. */
export async function runSave(steps: readonly SaveStepKind[], productId: string | null, deps: SaveDeps): Promise<SaveResult> {
  let id = productId;
  let product: Product | null = null;
  const done: SaveStepKind[] = [];
  for (const step of steps) {
    try {
      if (step === "create") {
        product = await deps.create();
        id = product.id;
      } else if (step === "update") {
        if (!id) throw new Error("Missing product id");
        product = await deps.update(id);
      } else {
        if (!id) throw new Error("Missing product id");
        await deps.putGroups(id);
      }
      done.push(step);
    } catch (error) {
      return { ok: false, failed: step, done, product, productId: id, error };
    }
  }
  return { ok: true, product, productId: id as string, done };
}
