/**
 * "AVISAR NO CELULAR": o encanamento da chave (permissao do navegador, service
 * worker, inscricao, servidor). Quem decide o estado e o texto e
 * `lib/owner-push-model.js`; aqui so se CONTA o que aconteceu.
 *
 * Replica o minimo de `lib/alert-push.ts` (o do painel) porque aquele importa o
 * OBJETO `api`, que nao pode entrar em `owner/`. Diferencas de proposito:
 *  - "Ligado" exige as duas pontas: a inscricao no navegador E o aparelho em
 *    `GET /alerts/push/devices`. So o navegador inscrito nao avisa ninguem.
 *  - Se o servidor recusa, a inscricao do navegador FICA: a nova tentativa usa
 *    o mesmo endpoint e a MESMA `Idempotency-Key` (`pushIntent`).
 *  - Ao ligar por aqui, grava no cache `mawall-preferencias` a chave
 *    `/__push-destino` = `/dono`: e o que o `push-sw.js` le, com o app
 *    fechado, para o toque na notificacao abrir o app do dono no aviso. Ao
 *    desligar, apaga.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  needsIosInstall,
  pushIntent,
  pushStateAfterDisable,
  pushStateAfterEnable,
  pushStateFromCheck,
  type OwnerPushIntent,
  type OwnerPushState,
} from "../../../lib/owner-push-model";
import { ownerIntentKey } from "../../owner-api";
import { alertsApi } from "./alerts-api";

const PREFERENCES_CACHE = "mawall-preferencias";
const DESTINATION_KEY = "/__push-destino";
const OWNER_DESTINATION = "/dono";
/** `navigator.serviceWorker.ready` nao tem prazo: sem este, a chave giraria para sempre. */
const WORKER_TIMEOUT_MS = 15_000;

function supported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function installedApp() {
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches)
  );
}

function iosNeedsInstall() {
  return needsIosInstall({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone: installedApp(),
  });
}

function keyBytes(base64url: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64url.length % 4)) % 4);
  const base64 = (base64url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const binary = window.atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return buffer;
}

function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/i.test(ua)) return "iPhone/iPad (app do dono)";
  if (/Android/i.test(ua)) return "Android (app do dono)";
  return "App do dono";
}

async function readyWorker(): Promise<ServiceWorkerRegistration | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), WORKER_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

async function rememberOwnerDestination(on: boolean) {
  try {
    if (typeof caches === "undefined") return;
    const cache = await caches.open(PREFERENCES_CACHE);
    if (on) {
      await cache.put(
        DESTINATION_KEY,
        new Response(OWNER_DESTINATION, { headers: { "content-type": "text/plain" } }),
      );
    } else {
      await cache.delete(DESTINATION_KEY);
    }
  } catch {
    // Sem cache o aviso ainda chega; o toque so abre o painel em vez do app.
  }
}

export function useAlertPush({ canView, canReceive }: { canView: boolean; canReceive: boolean }) {
  const [state, setState] = useState<OwnerPushState>("checking");
  const intent = useRef<OwnerPushIntent | null>(null);
  const offIntent = useRef<OwnerPushIntent | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const set = useCallback((next: OwnerPushState) => {
    if (alive.current) setState(next);
  }, []);

  const check = useCallback(async () => {
    if (!canView || busy.current) return;
    if (iosNeedsInstall()) return set(pushStateFromCheck({ iosNeedsInstall: true, supported: false, canReceive }));
    if (!supported()) return set(pushStateFromCheck({ iosNeedsInstall: false, supported: false, canReceive }));
    let key;
    try {
      key = await alertsApi.pushPublicKey();
    } catch {
      return set("check-failed");
    }
    const base = {
      iosNeedsInstall: false,
      supported: true,
      configured: Boolean(key.configured && key.publicKey),
      canReceive,
      permission: Notification.permission,
    };
    const early = pushStateFromCheck({ ...base, subscribed: false });
    if (early !== "off") return set(early);
    const subscription = await currentSubscription().catch(() => null);
    if (!subscription) return set("off");
    let registered = true;
    try {
      const { devices } = await alertsApi.pushDevices();
      registered = devices.some((device) => device.endpoint === subscription.endpoint);
    } catch {
      // A lista nao respondeu: vale o navegador (a conferencia volta ao reabrir).
    }
    set(pushStateFromCheck({ ...base, subscribed: true, registered }));
  }, [canReceive, canView, set]);

  useEffect(() => {
    void check();
    const again = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [check]);

  const enable = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      let key;
      try {
        key = await alertsApi.pushPublicKey();
      } catch {
        return set("error");
      }
      if (!key.configured || !key.publicKey) return set(pushStateAfterEnable({ configured: false }));
      if (Notification.permission === "denied") return set("denied");
      let permission: NotificationPermission = Notification.permission;
      if (permission !== "granted") {
        set("asking");
        try {
          permission = await Notification.requestPermission();
        } catch {
          return set("error");
        }
      }
      if (permission !== "granted") return set(pushStateAfterEnable({ permission }));
      set("busy");
      const registration = await readyWorker();
      if (!registration) return set("error");
      let subscription: PushSubscription | null = null;
      try {
        subscription =
          (await registration.pushManager.getSubscription()) ??
          (await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes(key.publicKey),
          }));
      } catch {
        return set("error");
      }
      const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return set("error");
      intent.current = pushIntent(intent.current, json.endpoint, ownerIntentKey);
      try {
        const answer = await alertsApi.pushSubscribe(
          { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, deviceLabel: deviceLabel() },
          { idempotencyKey: intent.current.key },
        );
        if (!answer.subscribed) return set("error");
      } catch {
        return set("error");
      }
      // Deu certo: a proxima vez e intencao nova.
      intent.current = null;
      await rememberOwnerDestination(true);
      set(pushStateAfterEnable({ permission: "granted" }));
    } finally {
      busy.current = false;
    }
  }, [set]);

  const disable = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      set("disabling");
      const subscription = await currentSubscription().catch(() => null);
      if (!subscription) {
        await rememberOwnerDestination(false);
        return set("off");
      }
      offIntent.current = pushIntent(offIntent.current, subscription.endpoint, ownerIntentKey);
      try {
        await alertsApi.pushUnsubscribe(subscription.endpoint, { idempotencyKey: offIntent.current.key });
      } catch {
        // O servidor ainda tem o aparelho e ainda vai mandar: continua ligado.
        return set(pushStateAfterDisable({ failed: true }));
      }
      offIntent.current = null;
      await subscription.unsubscribe().catch(() => undefined);
      await rememberOwnerDestination(false);
      set(pushStateAfterDisable({ failed: false }));
    } finally {
      busy.current = false;
    }
  }, [set]);

  return { state, enable, disable, retry: check };
}
