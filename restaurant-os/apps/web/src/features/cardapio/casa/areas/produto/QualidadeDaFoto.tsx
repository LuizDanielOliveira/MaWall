import { useTranslation } from "react-i18next";
import { useImageProbe } from "../../../../../lib/image-probe";
import { qualidadeDaFoto } from "./regras-do-produto";
import { useTraduzir } from "./use-produto-aberto";

/*
 * A QUALIDADE DA FOTO (conceito 5.2; T5 da tela de antes): uma linha de 13,5
 * apagada sob a foto, so quando ela nao esta bem ("Maior que o necessario: a
 * loja mostra ate 900 px."; "Foto de celular sem reduzir: cerca de 4 s no
 * 4G."), e quando o endereco nao abre uma foto. Nunca impede salvar. A medida
 * e a da tela de antes (`useImageProbe`: o navegador de quem cadastra, sem
 * servidor buscando endereco alheio). A linha fica na tela vazia (e viva para
 * o leitor de tela) quando a foto esta bem.
 * Comentario sem acento (catraca de i18n).
 */

export function QualidadeDaFoto({ url }: { url: string | null }) {
  const { t } = useTranslation();
  const traduzir = useTraduzir();
  const sonda = useImageProbe(url ?? "");
  const texto =
    sonda.status === "ready"
      ? traduzir(qualidadeDaFoto(sonda.measurement))
      : sonda.status === "broken"
        ? t("cardapio.casa.produto.foto.link.quebrado")
        : null;
  return (
    <p
      className={texto ? "cda-ed-qualidade" : "cda-ed-qualidade cda-ed-qualidade--vazia"}
      role="status"
      data-inv="2.aviso T5 E2.medicao.maior E2.medicao.crua E2.medicao.link-quebrado E2.medicao.nao-bloqueia"
    >
      {texto}
    </p>
  );
}
