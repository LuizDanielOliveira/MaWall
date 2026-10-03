import { useEffect, useState } from "react";

/*
 * O QR DA LOJA, num modulo sem componente: o heroi do Inicio, o painel
 * Situacao e o celular desenham o MESMO QR e baixam o MESMO arquivo. Mora fora
 * do .tsx porque a regra de recarga rapida (react-refresh) so aceita
 * componentes exportados de um arquivo de componente.
 */

/** O QR do link publico (o da LOJA; o de cada mesa mora em Mesas e QR). */
export function useStoreQr(link: string | null) {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false;
    setQr(null);
    if (!link) return;
    void import("qrcode-generator")
      .then(({ default: make }) => {
        if (stopped) return;
        const code = make(0, "M");
        code.addData(link);
        code.make();
        setQr(code.createDataURL(8, 4));
      })
      .catch(() => {
        // Sem QR a tela continua com o link escrito; nada a fazer.
      });
    return () => {
      stopped = true;
    };
  }, [link]);
  return qr;
}

/**
 * O gerador entrega GIF; a grafica e o WhatsApp pedem PNG. A conversao passa
 * por um canvas local — nada sai do aparelho.
 */
export function downloadPng(gif: string, name: string) {
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(image, 0, 0);
    const anchor = document.createElement("a");
    anchor.href = canvas.toDataURL("image/png");
    anchor.download = name;
    anchor.click();
  };
  image.src = gif;
}
