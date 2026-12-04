import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Brain, Code2, Cpu, Download, Monitor, Scale, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { canUseGpu, downloadAllModels, retryGpu } from "@/lib/local-ai";
import { markModelSaved, savedModels } from "@/lib/model-store";
import { toast } from "sonner";
import { MODELS } from "@/lib/models";
import burpo from "@/assets/burpo.png";

export const Route = createFileRoute("/models")({
  head: () => ({
    meta: [
      { title: "Compare Spark, Brain, Titan, Coder & Pocket — Burpo" },
      { name: "description", content: "Choose a Burpo model for math, coding, writing or quick questions. Compare strengths, limitations and approximate download sizes." },
      { property: "og:title", content: "Find your model — Burpo" },
      { property: "og:description", content: "Compare Burpo Spark, Brain, Titan, Coder and Pocket by task and download size." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ModelComparisonPage,
});

const guides = [
  { name: "Burpo Spark", icon: Zap, label: "Quick everyday questions", best: "Short explanations, simple summaries and brainstorming.", example: "Explain photosynthesis in three sentences.", limit: "Keep questions focused; detailed reasoning can be unreliable." },
  { name: "Burpo Brain", icon: Brain, label: "Smallest download", best: "Simple definitions, short rewrites and lightweight chat.", example: "Make this sentence easier to understand.", limit: "Despite its name, it is the smallest model—not the strongest for math or complex questions." },
  { name: "Burpo Titan", icon: Scale, label: "Math & deeper explanations", best: "Step-by-step explanations, basic math and questions with several parts.", example: "Solve 3x + 5 = 20 and check the answer.", limit: "A good starting point for reasoning among these small models, but double-check calculations." },
  { name: "Burpo Coder", icon: Code2, label: "Code & browser games", best: "Code snippets, debugging and small HTML or JavaScript games.", example: "Make a simple snake game in one HTML file.", limit: "Test generated code; large apps and difficult bugs may be beyond it." },
  { name: "Burpo Pocket", icon: Sparkles, label: "Writing & casual chat", best: "Short drafts, everyday conversation and simple creative ideas.", example: "Write a friendly email asking to reschedule a meeting.", limit: "Keep drafts short; not the first choice for complex math or coding." },
];

/** Which chip the local models use here, with a way back to the GPU. */
function DeviceNote() {
  const [gpu, setGpu] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let live = true;
    void canUseGpu().then((usable) => {
      if (live) setGpu(usable);
    });
    return () => {
      live = false;
    };
  }, []);

  if (gpu === null) return null;

  if (gpu)
    return (
      <span className="flex items-center gap-2">
        <Monitor className="size-4 text-primary" /> Local models use your graphics card in this browser
      </span>
    );

  return (
    <span className="flex flex-wrap items-center gap-2">
      <Cpu className="size-4 text-primary" /> Local models run on the CPU here — no usable graphics card
      <Button
        size="sm"
        variant="outline"
        disabled={checking}
        onClick={async () => {
          setChecking(true);
          setGpu(await retryGpu());
          setChecking(false);
        }}
      >
        {checking ? "Checking…" : "Try the GPU again"}
      </Button>
    </span>
  );
}

function ModelComparisonPage() {
  const { user } = useAuth();
  const saved = new Set(savedModels(user?.id ?? null));
  const [downloadStep, setDownloadStep] = useState<string | null>(null);

  async function downloadAll() {
    const local = MODELS.filter((m) => !m.cloud);
    setDownloadStep(`Preparing ${local.length} models…`);
    try {
      await downloadAllModels(
        local.map((m) => m.id),
        (i, total, name, progress) => {
          const label = MODELS.find((m) => m.id === name)?.name ?? name;
          setDownloadStep(`Model ${i + 1}/${total}: ${label} — ${Math.round(progress * 100)}%`);
        },
      );
      local.forEach((m) => markModelSaved(user?.id ?? null, m.id));
      toast.success("All five models are downloaded — they open from this device next time.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The download stopped. Try again.");
    } finally {
      setDownloadStep(null);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b-2 border-border bg-sidebar">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <Link to="/" className="flex items-center gap-2 font-pixel text-2xl font-bold">
            <img src={burpo} alt="" width={816} height={816} className="pixelated size-10" /> Burpo
          </Link>
          <Button asChild variant="outline" className="gap-2">
            <Link to="/"><ArrowLeft /> Back to chat</Link>
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-12">
        <p className="font-pixel text-sm text-primary">THE BURPO MODEL GUIDE</p>
        <h1 className="mt-3 text-4xl font-bold sm:text-5xl">Different questions. Different strengths.</h1>
        <p className="mt-5 max-w-3xl text-sm leading-7 text-muted-foreground">Start with Titan for math and explanations, Coder for code, Spark for quick questions, Pocket for writing, or Brain when download size matters most.</p>
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-3 border-y-2 border-border py-4 text-xs">
          <span className="flex items-center gap-2"><ShieldCheck className="size-4 text-primary" /> These five models run on your device</span>
          <span className="flex items-center gap-2"><Download className="size-4 text-primary" /> One-time download · runs on GPU or CPU</span>
          <DeviceNote />
        </div>

        <section aria-labelledby="comparison-heading" className="mt-10">
          <h2 id="comparison-heading" className="text-2xl font-bold">At a glance</h2>
          <div className="mt-4 overflow-x-auto border-2 border-border">
            <table className="w-full min-w-[560px] text-left text-sm">
              <caption className="sr-only">Burpo model strengths and approximate download sizes</caption>
              <thead className="bg-secondary"><tr><th scope="col" className="px-5 py-3">Model</th><th scope="col" className="px-5 py-3">Start here for</th><th scope="col" className="px-5 py-3">Download</th></tr></thead>
              <tbody>
                {guides.map((guide) => {
                  const model = MODELS.find((m) => m.name === guide.name);
                  return (
                    <tr key={guide.name} className="border-t border-border bg-card">
                      <th scope="row" className="px-5 py-4 font-pixel text-lg">{guide.name}</th>
                      <td className="px-5 py-4">{guide.label}</td>
                      <td className="whitespace-nowrap px-5 py-4">
                        {model?.size ?? "—"}
                        {model && saved.has(model.id) && (
                          <span className="ml-2 font-pixel text-xs text-primary">saved</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-6 text-muted-foreground">Sizes are approximate, not memory requirements. Speed depends on your device. These are suggested uses, not benchmark rankings.</p>
        </section>

        <section aria-labelledby="details-heading" className="mt-10">
          <h2 id="details-heading" className="text-2xl font-bold">Match the model to your question</h2>
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            {guides.map((guide) => (
              <article key={guide.name} className="pixel-box bg-card p-5 sm:p-6">
                <div className="flex items-center gap-3"><guide.icon className="size-6 shrink-0 text-primary" /><h3 className="text-2xl font-bold">{guide.name}</h3></div>
                <p className="mt-3 text-sm font-semibold text-primary">{guide.label}</p>
                <p className="mt-3 text-sm leading-6">{guide.best}</p>
                <p className="mt-5 text-xs font-semibold text-muted-foreground">EXAMPLE QUESTION</p>
                <blockquote className="mt-2 border-l-2 border-primary pl-3 text-sm leading-6">“{guide.example}”</blockquote>
                <p className="mt-5 text-xs leading-6 text-muted-foreground"><strong className="text-foreground">Keep in mind:</strong> {guide.limit}</p>
              </article>
            ))}
          </div>
        </section>
        <section className="mt-10 border-t-2 border-border pt-6" aria-labelledby="download-heading">
          <h2 id="download-heading" className="text-2xl font-bold">No room for a download?</h2>
          <p className="mt-3 max-w-3xl text-sm leading-7 text-muted-foreground">Burpo Instant needs no model download, but uses an outside service and may be busy. The five models above run on your device: they use your graphics card through WebGPU where it works, and otherwise switch to a slower CPU version that needs no graphics card at all. Local model processing stays on your device; ordinary chats are still saved to your account. Use Private chat to avoid saving chat history.</p>
          <p className="mt-3 max-w-3xl text-sm leading-7 text-muted-foreground">Each model downloads once and stays saved on this device for your account, so it opens from storage next time instead of downloading again. Models already fetched are marked <span className="font-pixel text-primary">saved</span> above.</p>
          <p className="mt-4 text-sm leading-7">Choose the matching name in the chat’s model picker. For math, check the final answer; for code, run and test it. Don’t rely on any of these models for medical, legal or financial decisions.</p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button onClick={downloadAll} disabled={downloadStep !== null} className="gap-2">
              <Download className="size-4" />
              {downloadStep ? "Downloading…" : "Download all five models"}
            </Button>
            {downloadStep && <span className="text-xs text-muted-foreground">{downloadStep}</span>}
          </div>
        </section>
      </main>
    </div>
  );
}
