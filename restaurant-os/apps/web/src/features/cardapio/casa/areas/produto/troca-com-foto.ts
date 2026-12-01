import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useCasa, type CasaSegurarTroca } from "../../casa-contexto";
import { assinarEnvios, cancelarEnvio, chaveDoEnvioDoProduto, lerRegistro } from "../../envios-de-foto";
import { chaveDaGaleria } from "./envio-de-midia";

/*
 * A TROCA DE MARCA COM A FOTO SUBINDO (conceito 4.3 e 4.11): a pessoa troca de
 * loja na barra de cima enquanto a foto do produto aberto sobe. A pergunta mora
 * no lugar da foto: "A foto do Calzone ainda esta subindo." com "Esperar" (o
 * foco nasce nele e o Esc vale o mesmo) e "Cancelar o envio".
 *   - "Esperar": a troca nao acontece agora (como na tela de antes, com algo
 *     subindo a troca nem acontece); a foto continua e a pessoa fica. Quando
 *     ela terminar, troca de loja de novo.
 *   - "Cancelar o envio": o envio para (a foto de antes continua) e a troca
 *     segue pela guarda da casa, que espera o cancelamento chegar e troca.
 *   - A foto terminou (subiu, falhou, ou o PATCH dela ja saiu e cancelar nao
 *     desfaz mais nada) com a pergunta aberta: ela fecha e a pessoa fica, a
 *     mesma regra da pergunta de saida da casa.
 * Contam a capa e a galeria deste produto (as duas sao foto); o video e o
 * envio que ficou para tras em outro produto ("Proximo", "Anterior") seguem a
 * regra de sempre da casa: espera ate 2 s e troca, e o envio continua.
 *
 * A GUARDA E UMA SO E E DA CASA: quem pergunta antes dela se registra no
 * contexto (`gravacao.segurarTroca`) e a guarda da troca de marca chama cada
 * um antes de decidir (useGuardaDeSaida, casa-gravacao-resumo.ts).
 * Comentario sem acento (catraca de i18n).
 */

/** Quem segura a troca de marca antes da guarda da casa (o tipo mora no contrato). */
export type SegurarTroca = CasaSegurarTroca;

/** As chaves dos envios de foto deste produto que a pergunta segura: a capa e a galeria. */
export function chavesDasFotos(produtoId: string): readonly string[] {
  return [chaveDoEnvioDoProduto(produtoId), chaveDaGaleria(produtoId)];
}

/** A foto deste produto ainda sobe e ainda da para cancelar (depois que o PATCH sai, cancelar nao desfaz nada). */
export function fotoSubindo(produtoId: string): boolean {
  return chavesDasFotos(produtoId).some((chave) => {
    const envio = lerRegistro(chave).envio;
    return envio !== null && envio.gravando !== true;
  });
}

export type TrocaComFoto = {
  /** A pergunta esta a vista. */
  aberta: boolean;
  /** "Esperar" (e o Esc): a troca nao acontece, a foto continua. */
  esperar: () => void;
  /** "Cancelar o envio": o envio para e a troca segue pela guarda da casa. */
  cancelar: () => void;
  /** Quem a casa chama antes da guarda dela (exportado para os testes). */
  segurar: SegurarTroca;
};

/**
 * A pergunta da troca de marca com a foto de `produtoId` subindo. `ativa`:
 * o perfil muda o cardapio (sem isso nao ha envio, e nada segura).
 */
export function useTrocaComFoto(produtoId: string, ativa: boolean): TrocaComFoto {
  const registrar = useCasa().gravacao.segurarTroca;
  const ler = useCallback(() => fotoSubindo(produtoId), [produtoId]);
  const subindo = useSyncExternalStore(assinarEnvios, ler, ler);
  const [aberta, setAberta] = useState(false);
  /* A troca pedida, guardada ate a pessoa decidir. */
  const seguir = useRef<(() => void) | null>(null);
  const agora = useRef({ produtoId, ativa });
  agora.current = { produtoId, ativa };

  /* Le o produto e a foto na hora do pedido: a guarda chama de dentro do clique na barra. */
  const segurar = useCallback<SegurarTroca>((continuar) => {
    const { produtoId: id, ativa: pode } = agora.current;
    if (!pode || !fotoSubindo(id)) return false;
    seguir.current = continuar;
    setAberta(true);
    return true;
  }, []);

  useEffect(() => registrar(segurar), [registrar, segurar]);

  /* Outro produto na mesma montagem: a pergunta era do de antes, e a troca guardada fica sem efeito. */
  useEffect(() => {
    seguir.current = null;
    setAberta(false);
  }, [produtoId]);

  /* O que segurava passou com a pergunta aberta: ela fecha e a pessoa fica. */
  useEffect(() => {
    if (!aberta || subindo) return;
    seguir.current = null;
    setAberta(false);
  }, [aberta, subindo]);

  const esperar = useCallback(() => {
    seguir.current = null;
    setAberta(false);
  }, []);

  const cancelar = useCallback(() => {
    const continuar = seguir.current;
    seguir.current = null;
    setAberta(false);
    for (const chave of chavesDasFotos(agora.current.produtoId)) cancelarEnvio(chave);
    /* A guarda da casa ainda ve o envio por um instante: espera o cancelamento chegar ("Terminando de salvar...") e troca. */
    continuar?.();
  }, []);

  return { aberta: aberta && subindo, esperar, cancelar, segurar };
}
