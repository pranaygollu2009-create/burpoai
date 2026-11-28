import { useChat } from "@ai-sdk/react";
import { Link } from "@tanstack/react-router";
import { type FileUIPart, type UIMessage } from "ai";
import { LocalChatTransport, canUseGpu } from "@/lib/local-ai";
import { keepModelsStored } from "@/lib/model-store";
import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, BookOpen, Copy, EyeOff, Globe, Menu, Mic, Paperclip, Square, Volume2 } from "lucide-react";
import { speak, stopSpeaking, listen, canListen } from "@/lib/voice";
import { Sources, SourcesContent, SourcesTrigger, Source } from "@/components/ai-elements/sources";
import { Attachment, AttachmentPreview, AttachmentRemove, Attachments } from "@/components/ai-elements/attachments";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { ThemeToggle } from "@/components/ThemeToggle";
import { dbThreads, usingLocalDb } from "@/lib/db";
import { MODELS, PICKER_MODELS, STATIC_HOST } from "@/lib/models";
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageAction, MessageActions, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputButton,
  usePromptInputAttachments,
  PromptInputSelect,
  PromptInputSelectContent,
  PromptInputSelectItem,
  PromptInputSelectTrigger,
  PromptInputSelectValue,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { Shimmer } from "@/components/ai-elements/shimmer";
import burpo from "@/assets/burpo.png";
import { MoonArt } from "@/components/MoonArt";
import { ArtifactPanel, useSignedUrl, type Artifact } from "./ArtifactPanel";
import { FileSpreadsheet, FileText, Gamepad2, Image as ImageIcon, Mail } from "lucide-react";

type AnyPart = { type: string; toolCallId?: string; state?: string; input?: unknown; output?: unknown };

function toArtifact(p: AnyPart): Artifact | null {
  if (p.type === "tool-create_artifact") {
    const inp = (p.input ?? {}) as { kind?: Artifact["kind"]; title?: string; content?: string };
    return {
      id: p.toolCallId ?? "",
      kind: inp.kind ?? "document",
      title: inp.title ?? "",
      content: inp.content ?? "",
      done: p.state === "output-available",
    };
  }
  if (p.type === "tool-generate_image") {
    const out = (p.output ?? {}) as { path?: string; dataUrl?: string; error?: string };
    const inp = (p.input ?? {}) as { prompt?: string };
    return {
      id: p.toolCallId ?? "",
      kind: "image",
      title: inp.prompt ?? "Image",
      content: out.path ?? out.dataUrl ?? "",
      done: p.state === "output-available" && !!(out.path || out.dataUrl),
    };
  }
  return null;
}

function codeArtifacts(m: { id: string; parts: unknown[] }, streaming: boolean): Artifact[] {
  const text = (m.parts as AnyPart[]).map((p) => (p.type === "text" ? (p as unknown as { text: string }).text : "")).join("");
  const out: Artifact[] = [];
  const re = /```(html|csv)\n([\s\S]*?)(```|$)/g;
  let x: RegExpExecArray | null;
  let i = 0;
  while ((x = re.exec(text))) {
    const kind = x[1] === "html" ? "html" : "spreadsheet";
    const title = x[1] === "html" ? (/<title>(.*?)<\/title>/i.exec(x[2] ?? "")?.[1] ?? "Live preview") : "Spreadsheet";
    out.push({ id: `${m.id}-${i++}`, kind, title, content: x[2] ?? "", done: x[3] === "```" || !streaming });
  }
  return out;
}

const KIND_ICON = { html: Gamepad2, spreadsheet: FileSpreadsheet, document: FileText, email: Mail, image: ImageIcon };

function ComposerAttachments() {
  const att = usePromptInputAttachments();
  if (!att.files.length) return null;
  return (
    <PromptInputHeader>
      <Attachments variant="inline">
        {att.files.map((f) => (
          <Attachment key={f.id} data={f} onRemove={() => att.remove(f.id)}>
            <AttachmentPreview />
            <span className="max-w-32 truncate text-xs">{f.filename}</span>
            <AttachmentRemove />
          </Attachment>
        ))}
      </Attachments>
    </PromptInputHeader>
  );
}

function AttachButton() {
  const att = usePromptInputAttachments();
  return (
    <PromptInputButton tooltip="Attach files" onClick={() => att.openFileDialog()}>
      <Paperclip className="size-4" />
    </PromptInputButton>
  );
}

const TEXTY = /^(text\/|application\/(json|xml|csv|javascript))/;

async function prepareFiles(files: FileUIPart[]) {
  const fileParts: FileUIPart[] = [];
  const textBits: string[] = [];
  for (const f of files) {
    if (TEXTY.test(f.mediaType) || /\.(csv|md|txt|json|tsv|js|ts|py|html)$/i.test(f.filename ?? "")) {
      const txt = await (await fetch(f.url)).text();
      textBits.push(`\n\n--- File: ${f.filename} ---\n${txt.slice(0, 200000)}`);
    } else {
      let url = f.url;
      if (url.startsWith("blob:")) {
        const b = await (await fetch(url)).blob();
        url = await new Promise<string>((r) => {
          const fr = new FileReader();
          fr.onload = () => r(fr.result as string);
          fr.readAsDataURL(b);
        });
      }
      fileParts.push({ ...f, url });
    }
  }
  return { fileParts, extra: textBits.join("") };
}

function ArtifactCard({ a, error, onOpen }: { a: Artifact; error?: string | undefined; onOpen: () => void }) {
  const Icon = KIND_ICON[a.kind];
  const signed = useSignedUrl(a.kind === "image" && a.done && !a.content.startsWith("data:") ? a.content : undefined);
  const img = a.content.startsWith("data:") ? a.content : signed;
  return (
    <button onClick={onOpen} className="pixel-box my-2 flex w-full max-w-md flex-col bg-card text-left transition-transform hover:-translate-y-0.5">
      {img && <img src={img} alt={a.title} className="aspect-square w-full border-b-2 border-border object-cover" />}
      <span className="flex items-center gap-3 p-3">
        <Icon className="size-5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{a.title || "Working…"}</span>
          <span className="block text-xs text-muted-foreground">
            {error ? error : a.done ? "Click to open" : <Shimmer>Creating…</Shimmer>}
          </span>
        </span>
      </span>
    </button>
  );
}

const SUGGESTIONS = [
  "Explain quantum computing like I'm 10",
  "Write a pixel-art themed short poem",
  "Help me plan a 3-day trip to Tokyo",
  "Debug: why is my React effect running twice?",
];

export function ChatWindow({
  threadId,
  initialMessages,
  initialModel,
  title,
  onOpenSidebar,
  onThreadChanged,
  privateMode = false,
}: {
  privateMode?: boolean;
  threadId: string;
  initialMessages: UIMessage[];
  initialModel: string;
  title: string;
  onOpenSidebar: () => void;
  onThreadChanged: () => void;
}) {
  const [model, setModel] = useState(initialModel);
  // Whether the model dropdown is open; a ref so the value handler always reads the latest.
  const modelPickerOpen = useRef(false);
  const [input, setInput] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const [recording, setRecording] = useState(false);
  const voiceRef = useRef(voiceMode);
  voiceRef.current = voiceMode;
  const seen = useRef<Set<string>>(new Set());
  const modelRef = useRef(model);
  modelRef.current = model;
  const titled = useRef(title !== "New chat");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const transport = useMemo(() => {
    // Model downloads report hundreds of times a second; one toast per percent is plenty.
    let shownPercent = -1;
    return new LocalChatTransport({
      threadId,
      privateMode,
      getModel: () => modelRef.current,
      onProgress: (text, progress) => {
        if (progress >= 1) {
          shownPercent = -1;
          toast.success("Model ready", { id: "model-load", description: undefined });
          return;
        }
        const percent = Math.round(progress * 100);
        if (percent === shownPercent) return;
        shownPercent = percent;
        toast.loading(`Downloading model… ${percent}%`, { id: "model-load", description: text.slice(0, 90) });
      },
      onNotice: (message) => {
        if (message) toast.loading(message, { id: "free-chat-retry" });
        else toast.dismiss("free-chat-retry");
      },
    });
  }, [threadId]);

  const { messages, sendMessage, status, stop } = useChat({
    id: threadId,
    messages: initialMessages,
    transport,
    onError: (err) => toast.error(err.message || "Something went wrong"),
    onFinish: ({ message }) => {
      onThreadChanged();
      if (voiceRef.current) {
        const t = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
        if (t) speak(t).catch((e) => toast.error(e.message));
      }
    },
  });

  const busy = status === "submitted" || status === "streaming";

  const busyNow = busy;
  const artifacts = useMemo(() => {
    const map = new Map<string, Artifact>();
    for (const m of messages) for (const p of m.parts as AnyPart[]) {
      const a = toArtifact(p);
      if (a) map.set(a.id, a);
    }
    messages.forEach((m, idx) => {
      if (m.role === "assistant") for (const a of codeArtifacts(m, idx === messages.length - 1 && busyNow)) map.set(a.id, a);
    });
    return map;
  }, [messages, busyNow]);

  useEffect(() => {
    if (seen.current.size === 0 && artifacts.size && !busy) {
      artifacts.forEach((_, k) => seen.current.add(k));
      return;
    }
    for (const [k] of artifacts) {
      if (!seen.current.has(k)) {
        seen.current.add(k);
        setOpenId(k);
      }
    }
  }, [artifacts, busy]);

  const active = openId ? artifacts.get(openId) : undefined;

  useEffect(() => {
    if (!busy) textareaRef.current?.focus();
  }, [busy, threadId]);

  // Settle the GPU question once per page load, so no message waits on it, and
  // ask the browser to keep downloaded model weights around.
  useEffect(() => {
    void canUseGpu();
    void keepModelsStored();
  }, []);

  async function send(text: string, files: FileUIPart[] = []) {
    let t = text.trim();
    if ((!t && !files.length) || busy) return;
    setInput("");
    stopSpeaking();
    if (modelRef.current.startsWith("cloud/") && (usingLocalDb() || STATIC_HOST)) {
      toast.error("Burpo Instant needs a cloud account. Pick a local model to chat in this browser.");
      return;
    }
    const { fileParts, extra } = await prepareFiles(files);
    if (fileParts.length) toast.info("Free models read text files only — images and PDFs were skipped.");
    if (!t) t = files.length ? "Please analyze the attached file(s)." : t;
    if (!titled.current && !privateMode) {
      titled.current = true;
      const newTitle = t.length > 48 ? t.slice(0, 48) + "…" : t;
      dbThreads.updateTitle(threadId, newTitle).then(({ error }) => {
        if (error) console.error(error);
        onThreadChanged();
      });
    }
    sendMessage({ text: t + extra });
  }

  function handleSubmit(msg: PromptInputMessage) {
    send(msg.text, msg.files);
  }

  const recognizer = useRef<{ stop: () => void } | null>(null);
  function toggleMic() {
    if (recording) {
      recognizer.current?.stop();
      return;
    }
    if (!canListen()) {
      toast.error("Voice typing isn't supported in this browser. Try Chrome or Edge.");
      return;
    }
    setRecording(true);
    recognizer.current = listen(
      (text) => {
        if (voiceRef.current) send(text);
        else setInput((prev) => (prev ? prev + " " : "") + text);
      },
      (err) => {
        setRecording(false);
        if (err) toast.error(err);
      },
    );
  }

  const lastIsUser = messages[messages.length - 1]?.role === "user";
  // The assistant message is created before its first token, so "no text yet"
  // is the real definition of thinking (it covers both the GPU load and the
  // CPU prefill, which can take a while).
  const lastText =
    messages[messages.length - 1]?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ??
    "";
  const thinking = busy && lastText.length === 0;

  return (
    <div className="flex h-full min-w-0">
    <div className={active ? "hidden h-full min-w-0 flex-1 flex-col lg:flex" : "flex h-full min-w-0 flex-1 flex-col"}>
      <header className="flex items-center gap-3 border-b-2 border-border px-4 py-3">
        <button className="md:hidden" onClick={onOpenSidebar} aria-label="Open menu">
          <Menu className="size-5" />
        </button>
        <h2 className="truncate text-lg">{privateMode ? "Private chat" : messages.length ? title === "New chat" ? "Chat" : title : "New chat"}</h2>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {privateMode && (
            <span className="pixel-box flex items-center gap-1 whitespace-nowrap bg-foreground px-2 py-0.5 text-xs text-background">
              <EyeOff className="size-3" /> Nothing is saved
            </span>
          )}
          <ThemeToggle />
          <Link
            to="/models"
            aria-label="Model guide"
            title="Model guide"
            className="pixel-box flex shrink-0 items-center gap-1 whitespace-nowrap bg-card px-2 py-1 font-pixel text-xs transition-transform hover:-translate-y-0.5"
          >
            <BookOpen className="size-3 shrink-0" />
            <span className="hidden sm:inline">Models</span>
          </Link>
        </div>
      </header>

      <Conversation className="pixel-grid flex-1">
        <ConversationContent className="mx-auto w-full max-w-3xl px-4 py-8">
          {messages.length === 0 ? (
            <ConversationEmptyState>
              <div className="relative">
                <img src={burpo} alt="Burpo" width={816} height={816} className="pixelated h-40 w-40" />
                <MoonArt className="pointer-events-none absolute -right-24 top-6 hidden size-16 sm:block sm:size-20" />
              </div>
              <h3 className="mt-2 text-3xl font-bold">What's on your mind?</h3>
              <div className="mt-6 grid w-full max-w-xl gap-3 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    className="pixel-box bg-card p-3 text-left text-sm transition-transform hover:-translate-y-0.5"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </ConversationEmptyState>
          ) : (
            messages.map((m, mi) => {
              const isLast = mi === messages.length - 1;
              const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
              return (
                <Message from={m.role} key={m.id}>
                  <MessageContent
                    className={
                      m.role === "user"
                        ? "pixel-box !rounded-none !bg-primary !text-primary-foreground"
                        : "!bg-transparent"
                    }
                  >
                    {m.role === "assistant" && isLast && busy && text && (
                      <div className="mb-2 flex items-center gap-2">
                        <img
                          src={burpo}
                          alt=""
                          width={816}
                          height={816}
                          className="pixelated size-5 animate-pulse"
                        />
                        <span className="font-pixel text-[11px] text-muted-foreground">
                          Burpo is writing…
                        </span>
                      </div>
                    )}
                    {m.parts.map((p, i) => {
                      if (p.type === "reasoning" && p.text) {
                        return (
                          <Reasoning key={i} isStreaming={isLast && status === "streaming"} defaultOpen={false}>
                            <ReasoningTrigger />
                            <ReasoningContent>{p.text}</ReasoningContent>
                          </Reasoning>
                        );
                      }
                      const art = toArtifact(p as AnyPart);
                      if (art) {
                        const err = ((p as AnyPart).output as { error?: string } | undefined)?.error;
                        return <ArtifactCard key={i} a={art} error={err} onOpen={() => setOpenId(art.id)} />;
                      }
                      if (p.type === "file") {
                        return p.mediaType.startsWith("image/") ? (
                          <img key={i} src={p.url} alt={p.filename ?? "upload"} className="pixel-box max-h-60 max-w-full" />
                        ) : (
                          <span key={i} className="flex items-center gap-2 text-sm"><Paperclip className="size-4" />{p.filename ?? "file"}</span>
                        );
                      }
                      if (p.type === "text") {
                        const shown = m.role === "user" ? p.text.split("\n\n--- File: ")[0] : p.text;
                        return m.role === "user" ? (
                          <p key={i} className="whitespace-pre-wrap">{shown}</p>
                        ) : (
                          <MessageResponse key={i}>{p.text}</MessageResponse>
                        );
                      }
                      return null;
                    })}
                  </MessageContent>
                  {(() => {
                    const srcs = m.parts.filter((p) => p.type === "source-url") as { url: string; title?: string; sourceId: string }[];
                    if (!srcs.length) return null;
                    return (
                      <Sources>
                        <SourcesTrigger count={srcs.length} />
                        <SourcesContent>
                          {srcs.map((s) => <Source key={s.sourceId} href={s.url} title={s.title ?? s.url} />)}
                        </SourcesContent>
                      </Sources>
                    );
                  })()}
                  {m.role === "assistant" && text && !(isLast && busy) && (
                    <MessageActions>
                      <MessageAction
                        tooltip="Copy"
                        onClick={() => {
                          navigator.clipboard.writeText(text);
                          toast.success("Copied");
                        }}
                      >
                        <Copy className="size-4" />
                      </MessageAction>
                      <MessageAction tooltip="Read aloud" onClick={() => speak(text).catch((e) => toast.error(e.message))}>
                        <Volume2 className="size-4" />
                      </MessageAction>
                    </MessageActions>
                  )}
                </Message>
              );
            })
          )}
          {thinking && (
            <div className="flex items-center gap-2">
              <img src={burpo} alt="" width={816} height={816} className="pixelated h-8 w-8 animate-bounce" />
              <Shimmer className="font-pixel">Burpo is thinking…</Shimmer>
            </div>
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>

      <div className="mx-auto w-full max-w-3xl px-4 pb-4">
        <PromptInput onSubmit={handleSubmit} multiple maxFileSize={10 * 1024 * 1024} onError={(e) => toast.error(e.message)} className="pixel-box bg-card [&_[data-slot=input-group]]:rounded-none">
          <ComposerAttachments />
          <PromptInputTextarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={recording ? "Listening… tap the mic to stop" : "Message Burpo…"}
            autoFocus
          />
          <PromptInputFooter>
            <PromptInputTools>
              <AttachButton />
              <PromptInputButton tooltip={recording ? "Stop recording" : "Speak"} onClick={toggleMic} className={cn(recording && "animate-pulse bg-destructive text-destructive-foreground")}>
                {recording ? <Square className="size-4" /> : <Mic className="size-4" />}
              </PromptInputButton>
              <PromptInputButton tooltip="Voice mode: Burpo talks back" onClick={() => { setVoiceMode((v) => !v); stopSpeaking(); }} className={cn(voiceMode && "bg-primary text-primary-foreground hover:bg-primary/90")}>
                <AudioLines className="size-4" />
              </PromptInputButton>
              <PromptInputSelect
                value={model}
                onOpenChange={(open) => {
                  modelPickerOpen.current = open;
                }}
                onValueChange={(next) => {
                  // Radix's hidden form <select> replays a stale value on re-render
                  // (e.g. while sending); only a real dropdown pick changes the model.
                  if (!modelPickerOpen.current) return;
                  setModel(next);
                  // Remember the pick so the chat reopens on the same model.
                  dbThreads.updateModel(threadId, next).then(({ error }) => {
                    if (error) toast.error(error.message);
                    onThreadChanged();
                  });
                }}
              >
                <PromptInputSelectTrigger className="min-w-0 font-pixel">
                  {/* Name only: without explicit children Radix mirrors the whole
                      item (including the blurb) into the closed control. */}
                  <PromptInputSelectValue>{MODELS.find((m) => m.id === model)?.name ?? "Model"}</PromptInputSelectValue>
                </PromptInputSelectTrigger>
                <PromptInputSelectContent>
                  {PICKER_MODELS.map((m) => (
                    <PromptInputSelectItem key={m.id} value={m.id}>
                      <span className="font-medium">{m.name}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{m.blurb}</span>
                    </PromptInputSelectItem>
                  ))}
                </PromptInputSelectContent>
              </PromptInputSelect>
            </PromptInputTools>
            <PromptInputSubmit status={status} onStop={stop} disabled={false} className="shrink-0 rounded-none" />
          </PromptInputFooter>
        </PromptInput>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          {STATIC_HOST
            ? "Models run on your device after a one-time download."
            : "Burpo Instant needs no download. Other models run on your device after a one-time download."}{" "}
          Burpo can make mistakes.
        </p>
      </div>
    </div>
    {active && (
      <div className="h-full w-full lg:w-[55%] lg:shrink-0">
        <ArtifactPanel key={active.id} artifact={active} onClose={() => setOpenId(null)} />
      </div>
    )}
    </div>
  );
}
