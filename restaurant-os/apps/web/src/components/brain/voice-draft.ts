/** Browser recognition is optional and may use a remote browser-provider service. */
export type VoicePhase = "idle" | "starting" | "listening" | "stopping" | "ready" | "permission" | "noSpeech" | "unavailable" | "timeout" | "cancelled";
type RecognitionResult = { length: number; [index: number]: { 0: { transcript: string }; isFinal: boolean } };
export type BrowserRecognition = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: { results: RecognitionResult }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type RecognitionConstructor = new () => BrowserRecognition;
export function recognitionConstructor(view: Window): RecognitionConstructor | undefined {
  const browser = view as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  if (!view.isSecureContext) return undefined;
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

/** No recording, upload, persistence, auto-restart or chat action in this adapter. */
export function createVoiceDraftSession({ create, onPhase, onText, schedule, clear }: {
  create: () => BrowserRecognition;
  onPhase: (phase: VoicePhase) => void;
  onText: (text: string) => void;
  schedule: (callback: () => void, ms: number) => number;
  clear: (id: number) => void;
}) {
  let current: BrowserRecognition | null = null;
  let timeout: number | undefined;
  let text = "";
  let stopping = false;
  let disposed = false;
  function release(abort = false) {
    const engine = current;
    current = null;
    stopping = false;
    if (timeout !== undefined) clear(timeout);
    timeout = undefined;
    if (engine) {
      engine.onstart = engine.onresult = engine.onerror = engine.onend = null;
      if (abort) { try { engine.abort(); } catch { /* Already ended. */ } }
    }
  }
  function fail(phase: VoicePhase) {
    release(true);
    text = "";
    onText("");
    onPhase(phase);
  }
  return {
    start(lang: string) {
      if (disposed || current) return;
      text = "";
      onText("");
      let engine: BrowserRecognition;
      try { engine = create(); } catch { onPhase("unavailable"); return; }
      current = engine;
      engine.lang = lang;
      engine.continuous = false;
      engine.interimResults = true;
      engine.maxAlternatives = 1;
      engine.onstart = () => { if (current === engine && !stopping) onPhase("listening"); };
      engine.onresult = event => {
        if (current !== engine) return;
        const parts: string[] = [];
        for (let index = 0; index < event.results.length; index++) parts.push(event.results[index][0].transcript);
        text = parts.join(" ").trim();
        if (text.length > 4000) { fail("unavailable"); return; }
        onText(text);
      };
      engine.onerror = event => {
        if (current !== engine) return;
        fail(event.error === "not-allowed" || event.error === "service-not-allowed" ? "permission"
          : event.error === "no-speech" ? "noSpeech" : "unavailable");
      };
      engine.onend = () => {
        if (current !== engine) return;
        release();
        onPhase(text ? "ready" : "noSpeech");
      };
      onPhase("starting");
      timeout = schedule(() => { if (current === engine) fail("timeout"); }, 45_000);
      try { engine.start(); } catch { fail("unavailable"); }
    },
    stop() {
      if (!current || stopping) return;
      stopping = true;
      const engine = current;
      onPhase("stopping");
      if (timeout !== undefined) clear(timeout);
      timeout = schedule(() => { if (current === engine) fail("timeout"); }, 2_000);
      // stop requests the final result. abort is reserved for discard/teardown.
      try { engine.stop(); } catch { fail("unavailable"); }
    },
    cancel() {
      if (disposed) return;
      release(true);
      text = "";
      onText("");
      onPhase("cancelled");
    },
    dispose() { disposed = true; release(true); text = ""; },
  };
}
