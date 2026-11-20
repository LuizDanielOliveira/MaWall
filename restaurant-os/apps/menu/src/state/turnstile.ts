export type CaptchaDescriptor = { provider: 'turnstile' | 'recaptcha'; siteKey: string };
type WidgetOptions = {
  sitekey: string; action: 'checkout' | 'customer-login'; theme: 'auto'; size: 'flexible';
  'response-field': false;
  /** "interaction-only": nada aparece a menos que o Cloudflare exija um toque. */
  appearance?: 'always' | 'interaction-only';
  'before-interactive-callback'?: () => void;
  callback: (token: string) => void;
  'error-callback': () => void;
  'expired-callback': () => void;
  'timeout-callback': () => void;
};
export type Turnstile = {
  render: (element: HTMLElement, options: WidgetOptions) => string;
  remove: (id: string) => void;
};
declare global { interface Window { turnstile?: Turnstile } }

const SOURCE = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<Turnstile> | null = null;

/** Loaded from the fixed provider origin: by a checkout that is ready to send (state/captcha-warm.ts) or by the submit itself. */
export function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SOURCE; script.async = true; script.defer = true;
    const timer = window.setTimeout(() => fail(), 15_000);
    const finish = () => { window.clearTimeout(timer); script.onload = null; script.onerror = null; };
    const fail = () => { finish(); script.remove(); loading = null; reject(new Error('captcha_load_failed')); };
    script.onload = () => {
      if (!window.turnstile) return fail();
      finish(); resolve(window.turnstile);
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

/** A proof is intentionally absent from every durable draft/journal type. */
export function sealCaptchaIntoBody(body: string, token?: string | null): string {
  if (!token) return body;
  if (token.length > 2048 || body[0] !== '{' || body.length <= 2) throw new TypeError('captcha_body');
  return `{"captchaToken":${JSON.stringify(token)},${body.slice(1)}`;
}
