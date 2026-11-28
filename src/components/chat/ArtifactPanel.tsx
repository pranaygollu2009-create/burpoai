import { useEffect, useMemo, useState } from "react";
import { Code, Copy, Download, Eye, Mail, X } from "lucide-react";
import { toast } from "sonner";
import { getSupabase } from "@/integrations/supabase/client";
import { MessageResponse } from "@/components/ai-elements/message";
import { cn } from "@/lib/utils";

export type Artifact = {
  id: string;
  kind: "html" | "spreadsheet" | "document" | "email" | "image";
  title: string;
  content: string; // for image: storage path
  done: boolean;
};

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

export function parseEmail(text: string) {
  const lines = text.split("\n");
  const headers: { to?: string; subject?: string; cc?: string } = {};
  let i = 0;
  for (; i < lines.length; i++) {
    const m = /^(To|Subject|Cc|From):\s*(.*)$/i.exec(lines[i] ?? "");
    if (!m) break;
    (headers as Record<string, string>)[m[1]!.toLowerCase()] = m[2] ?? "";
  }
  return { to: headers.to ?? "", subject: headers.subject ?? "", cc: headers.cc ?? "", body: lines.slice(i).join("\n").trim() };
}

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function useSignedUrl(path: string | undefined) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const sb = path ? getSupabase() : null;
    if (!path || !sb) return;
    sb.storage
      .from("artifacts")
      .createSignedUrl(path, 60 * 60)
      .then(({ data }) => setUrl(data?.signedUrl));
  }, [path]);
  return url;
}

const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "artifact";

export function ArtifactPanel({ artifact, onClose }: { artifact: Artifact; onClose: () => void }) {
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const isData = artifact.content.startsWith("data:");
  const signed = useSignedUrl(artifact.kind === "image" && artifact.done && !isData ? artifact.content : undefined);
  const imgUrl = isData ? artifact.content : signed;
  const rows = useMemo(() => (artifact.kind === "spreadsheet" ? parseCsv(artifact.content) : []), [artifact]);
  const email = useMemo(() => (artifact.kind === "email" ? parseEmail(artifact.content) : null), [artifact]);
  const showCode = artifact.kind === "html" && (tab === "code" || !artifact.done);

  function doDownload() {
    const n = slug(artifact.title);
    if (artifact.kind === "html") download(`${n}.html`, artifact.content, "text/html");
    else if (artifact.kind === "spreadsheet") download(`${n}.csv`, artifact.content, "text/csv");
    else if (artifact.kind === "image" && imgUrl)
      fetch(imgUrl).then((r) => r.blob()).then((b) => download(`${n}.png`, b, "image/png"));
    else download(`${n}.md`, artifact.content, "text/markdown");
  }

  return (
    <aside className="flex h-full min-w-0 flex-col border-l-2 border-border bg-card">
      <div className="flex items-center gap-2 border-b-2 border-border px-3 py-2">
        <span className="pixel-box bg-primary px-2 py-0.5 font-pixel text-xs uppercase text-primary-foreground">
          {artifact.kind === "html" ? "app" : artifact.kind}
        </span>
        <h3 className="min-w-0 flex-1 truncate text-base">{artifact.title || "Untitled"}</h3>
        {artifact.kind === "html" && (
          <div className="flex border-2 border-border">
            <button
              className={cn("p-1.5", tab === "preview" && "bg-accent")}
              onClick={() => setTab("preview")}
              aria-label="Preview"
            >
              <Eye className="size-4" />
            </button>
            <button className={cn("p-1.5", tab === "code" && "bg-accent")} onClick={() => setTab("code")} aria-label="Code">
              <Code className="size-4" />
            </button>
          </div>
        )}
        {artifact.kind !== "image" && (
          <button
            className="p-1.5"
            aria-label="Copy"
            onClick={() => {
              navigator.clipboard.writeText(artifact.content);
              toast.success("Copied");
            }}
          >
            <Copy className="size-4" />
          </button>
        )}
        <button className="p-1.5" aria-label="Download" onClick={doDownload} disabled={!artifact.done}>
          <Download className="size-4" />
        </button>
        <button className="p-1.5" aria-label="Close panel" onClick={onClose}>
          <X className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {artifact.kind === "html" &&
          (showCode ? (
            <pre className="whitespace-pre-wrap break-all p-4 text-xs">{artifact.content || "Writing code…"}</pre>
          ) : (
            <iframe
              title={artifact.title}
              srcDoc={artifact.content}
              sandbox="allow-scripts allow-modals allow-pointer-lock allow-popups"
              className="h-full w-full bg-background"
            />
          ))}

        {artifact.kind === "spreadsheet" && (
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 bg-secondary">
              <tr>
                <th className="w-10 border border-border px-2 py-1 font-pixel text-xs text-muted-foreground">#</th>
                {(rows[0] ?? []).map((h, i) => (
                  <th key={i} className="border border-border px-2 py-1 text-left font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(1).map((r, ri) => (
                <tr key={ri} className="odd:bg-background">
                  <td className="border border-border px-2 py-1 text-center font-pixel text-xs text-muted-foreground">
                    {ri + 1}
                  </td>
                  {r.map((c, ci) => (
                    <td
                      key={ci}
                      className={cn(
                        "border border-border px-2 py-1",
                        /^[-$€£(]?[\d,.]+%?\)?$/.test(c.trim()) && "text-right tabular-nums",
                      )}
                    >
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {artifact.kind === "document" && (
          <div className="mx-auto max-w-2xl p-6">
            <MessageResponse>{artifact.content}</MessageResponse>
          </div>
        )}

        {email && (
          <div className="p-4">
            <div className="pixel-box bg-background">
              <div className="space-y-1 border-b-2 border-border p-4 text-sm">
                <p>
                  <span className="text-muted-foreground">To:</span> {email.to}
                </p>
                {email.cc && (
                  <p>
                    <span className="text-muted-foreground">Cc:</span> {email.cc}
                  </p>
                )}
                <p className="font-semibold">
                  <span className="font-normal text-muted-foreground">Subject:</span> {email.subject}
                </p>
              </div>
              <div className="p-4">
                <MessageResponse>{email.body}</MessageResponse>
              </div>
            </div>
            {artifact.done && (
              <a
                href={`mailto:${encodeURIComponent(email.to)}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`}
                className="pixel-box mt-4 inline-flex items-center gap-2 bg-primary px-4 py-2 font-pixel text-primary-foreground"
              >
                <Mail className="size-4" /> Open in mail app
              </a>
            )}
          </div>
        )}

        {artifact.kind === "image" && (
          <div className="flex h-full items-center justify-center p-4">
            {imgUrl ? (
              <img src={imgUrl} alt={artifact.title} className="pixel-box max-h-full max-w-full" />
            ) : (
              <p className="font-pixel text-muted-foreground">{artifact.done ? "Loading image…" : "Painting pixels…"}</p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
