import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge, Button, Card, Input } from "@/components/base";
import { useConfirm } from "@/components/base/Confirm";
import { CONTENT_LABEL, reasonLabel } from "@/lib/contentReportsCore";
import { decideContent, fetchContentReports, type ContentReportRow } from "@/lib/contentReports";

const where = (r: ContentReportRow) => (r.target_table === "posts" ? `/comunidade?post=${r.target_id}` : r.target_table === "post_comments" && r.post_id ? `/comunidade?post=${r.post_id}` : r.house_owner ? `/casa/${r.house_owner}${r.target_table === "services" ? "?aba=servicos" : r.target_table === "events" ? "?aba=rituais" : ""}` : null);

/** Denúncias de publicação, comentário, serviço, ritual e página. Nada sai do ar sozinho (só foto de criança sem autorização); quem decide é a moderação. */
export default function ContentReportsCard() {
  const confirm = useConfirm();
  const [rows, setRows] = useState<ContentReportRow[] | null | string>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setRows(await fetchContentReports()), []);
  useEffect(() => { void load(); }, [load]);

  const decide = async (r: ContentReportRow, action: "manter" | "remover") => {
    const note = notes[r.target_id] ?? "";
    if (action === "remover") {
      if (note.trim().length < 10) return void toast.error("Escreva o motivo (mínimo de 10 letras). A casa vai ler.");
      if (!(await confirm({ title: "Retirar do ar?", message: "Só este conteúdo sai. Quem publicou recebe o motivo; a casa pode contestar em 7 dias.", confirmLabel: "Retirar do ar", danger: true }))) return;
    }
    setBusy(true);
    const error = await decideContent(r, action, note);
    setBusy(false);
    if (error) return void toast.error(error);
    toast.success(action === "manter" ? "Mantido. Denúncia encerrada." : "Retirado do ar. Quem publicou foi avisado.");
    await load();
  };

  return (
    <Card className="p-5 space-y-3">
      <h2 className="font-display font-bold text-lg">Denúncias de conteúdo</h2>
      {rows === null ? <p className="text-sm text-muted-foreground">Esta fila começa com a próxima atualização do banco (0245). Até lá, as denúncias chegam em Suporte, como chamados.</p>
        : typeof rows === "string" ? <p role="alert" className="text-sm text-destructive">{rows}</p>
        : rows.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma denúncia aberta.</p>
        : rows.map((r) => {
          const to = where(r), key = `${r.target_table}:${r.target_id}`;
          return (
            <div key={key} data-testid="denuncia" className="rounded-xl border border-border p-3 space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="muted">{CONTENT_LABEL[r.target_table]}</Badge>
                {r.reasons.map((x) => <Badge key={x} tone={x === "menor" || x === "odio" ? "danger" : "gold"}>{reasonLabel(x)}</Badge>)}
                {r.hidden && <Badge tone="primary">Oculto por precaução</Badge>}
                <span className="text-xs text-muted-foreground">{r.n_reports} {r.n_reports === 1 ? "denúncia" : "denúncias"} · desde {new Date(r.first_report).toLocaleString("pt-BR")}</span>
              </div>
              <p className="font-semibold">{r.house_name ?? "Conteúdo já apagado"}{r.target_table === "post_comments" && r.author_name ? ` · comentário de ${r.author_name}` : ""}</p>
              {r.excerpt && <p className="whitespace-pre-line text-muted-foreground">“{r.excerpt}”</p>}
              {r.details.length > 0 && <ul className="list-disc pl-5 text-muted-foreground">{r.details.map((d, i) => <li key={i}>{d}</li>)}</ul>}
              {to && <Link to={to} target="_blank" className="inline-block text-sm font-semibold text-primary hover:underline">Ver o conteúdo</Link>}
              <Input aria-label="Motivo da decisão" placeholder="Motivo (obrigatório para retirar)" maxLength={500} value={notes[r.target_id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [r.target_id]: e.target.value }))} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(r, "manter")}>Manter no ar</Button>
                {r.target_table !== "houses" ? <Button size="sm" variant="danger" disabled={busy} onClick={() => void decide(r, "remover")}>Retirar do ar</Button>
                  : <span className="self-center text-xs text-muted-foreground">Para tirar a casa inteira do ar, suspenda a conta pelo Suporte.</span>}
              </div>
            </div>
          );
        })}
    </Card>
  );
}
