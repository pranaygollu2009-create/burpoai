// Free voice using the browser's built-in speech recognition and speech synthesis.

type Rec = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export function canListen() {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  return !!(w["SpeechRecognition"] || w["webkitSpeechRecognition"]);
}

export function listen(onText: (text: string) => void, onEnd: (err?: string) => void) {
  const w = window as unknown as Record<string, new () => Rec>;
  const Ctor = w["SpeechRecognition"] || w["webkitSpeechRecognition"];
  if (!Ctor) throw new Error("Voice typing not supported");
  const rec = new Ctor();
  rec.lang = navigator.language || "en-US";
  rec.interimResults = false;
  rec.continuous = true;
  let text = "";
  let err: string | undefined;
  rec.onresult = (e) => {
    text = Array.from(e.results).map((r) => r[0]?.transcript ?? "").join(" ");
  };
  rec.onerror = (e) => {
    err = e.error === "not-allowed" ? "Microphone access was blocked." : `Couldn't hear that (${e.error})`;
  };
  rec.onend = () => {
    if (text.trim()) onText(text.trim());
    onEnd(err);
  };
  rec.start();
  return rec;
}

export function stopSpeaking() {
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}

export async function speak(text: string, onEnd?: () => void) {
  stopSpeaking();
  if (!window.speechSynthesis) throw new Error("Your browser can't read aloud.");
  const clean = text.replace(/```[\s\S]*?```/g, " code block ").replace(/[#*_`>\[\]()]/g, "");
  const u = new SpeechSynthesisUtterance(clean);
  u.onend = () => onEnd?.();
  window.speechSynthesis.speak(u);
}
