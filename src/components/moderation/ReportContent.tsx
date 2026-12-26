import { useId, useState } from "react";
import { toast } from "sonner";
import { Button, Modal, Textarea } from "@/components/base";
import { CONTENT_LABEL, CONTENT_REASONS, validateContentReport } from "@/lib/contentReportsCore";
import { reportContent, type ContentTarget } from "@/lib/contentReports";

/** Denúncia de publicação, comentário, serviço, ritual ou página. Quem publicou nunca sabe quem denunciou. */
export default function ReportContent({ target, onClose }: { target: ContentTarget | null; onClose: () => void }) {
  const name = useId();
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => { if (!busy) { setReason(""); setDetails(""); onClose(); } };
  const send = async () => {
    if (!target) return;
    const problem = validateContentReport({ reason, details });
    if (problem) return void toast.error(problem);
    setBusy(true);
    const error = await reportContent(target, reason, details);
    setBusy(false);
    if (error) return void toast.error(error);
    toast.success("Denúncia enviada. A administração vai analisar.");
    setReason(""); setDetails(""); onClose();
  };
  return (
    <Modal open={target !== null} onClose={close} title={`Denunciar ${target ? (CONTENT_LABEL[target.table] ?? "conteúdo").toLowerCase() : ""}`} maxWidth="max-w-md">
      <fieldset className="space-y-1">
        <legend className="mb-1 text-sm text-muted-foreground">Qual é o motivo? Quem publicou não fica sabendo quem denunciou.</legend>
        {CONTENT_REASONS.map((r) => (
          <label key={r.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 text-sm hover:bg-muted">
            <input type="radio" name={name} className="h-4 w-4 shrink-0" checked={reason === r.id} onChange={() => setReason(r.id)} /> {r.label}
          </label>
        ))}
      </fieldset>
      <Textarea className="mt-2" rows={3} maxLength={500} aria-label="Conte o que aconteceu" placeholder={reason === "outro" ? "Conte o que aconteceu" : "Conte o que aconteceu (opcional)"} value={details} onChange={(e) => setDetails(e.target.value)} />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={close}>Cancelar</Button>
        <Button disabled={busy || !reason} onClick={() => void send()}>{busy ? "Enviando…" : "Enviar denúncia"}</Button>
      </div>
    </Modal>
  );
}
