import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Button, Modal, Textarea } from "@/components/base";

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Ação sem volta (apagar, cancelar, devolver dinheiro): o botão de confirmar fica vermelho. */
  danger?: boolean;
}

type Ask = (options: ConfirmOptions) => Promise<boolean>;

export interface ReasonOptions {
  title: string;
  message?: string;
  min: number;
  confirmLabel?: string;
}
type AskReason = (options: ReasonOptions) => Promise<string | null>;

// Sem o provedor (testes), cai na janela do navegador em vez de não perguntar nada.
const Ctx = createContext<Ask>(async (o) => window.confirm(o.message ? `${o.title}\n${o.message}` : o.title));

const ReasonCtx = createContext<AskReason>(async (o) => {
  const v = (window.prompt(o.title) ?? "").trim();
  return v.length >= o.min ? v : null;
});

/** Pede um motivo por escrito (vai para o histórico). Devolve o texto, ou null se a pessoa desistiu. O botão só libera com o mínimo de letras. */
// eslint-disable-next-line react-refresh/only-export-components
export const useAskReason = () => useContext(ReasonCtx);

/** Pergunta dentro do app, no lugar da janela "OK / Cancelar" do navegador. Devolve true se a pessoa confirmou. */
// eslint-disable-next-line react-refresh/only-export-components
export const useConfirm = () => useContext(Ctx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ask = useCallback<Ask>((o) => {
    resolver.current?.(false); // uma pergunta nova encerra a anterior
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setOptions(o);
    });
  }, []);

  const finish = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOptions(null);
  };

  const [reasonOptions, setReasonOptions] = useState<ReasonOptions | null>(null);
  const [text, setText] = useState("");
  const reasonResolver = useRef<((v: string | null) => void) | null>(null);
  const askReason = useCallback<AskReason>((o) => {
    reasonResolver.current?.(null);
    return new Promise<string | null>((resolve) => {
      reasonResolver.current = resolve;
      setText("");
      setReasonOptions(o);
    });
  }, []);
  const finishReason = (v: string | null) => {
    reasonResolver.current?.(v);
    reasonResolver.current = null;
    setReasonOptions(null);
  };
  const missing = Math.max(0, (reasonOptions?.min ?? 0) - text.trim().length);

  return (
    <Ctx.Provider value={ask}>
      <ReasonCtx.Provider value={askReason}>{children}</ReasonCtx.Provider>
      <Modal open={reasonOptions !== null} onClose={() => finishReason(null)} title={reasonOptions?.title} maxWidth="max-w-sm">
        {reasonOptions?.message && <p className="text-sm text-muted-foreground mb-3">{reasonOptions.message}</p>}
        <Textarea aria-label="Motivo" rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreva o motivo" />
        <p className="text-xs text-muted-foreground mt-1">{missing > 0 ? `Faltam ${missing} letras. O motivo fica no histórico.` : "O motivo fica no histórico."}</p>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => finishReason(null)}>Voltar</Button>
          <Button disabled={missing > 0} onClick={() => finishReason(text.trim())}>{reasonOptions?.confirmLabel ?? "Confirmar"}</Button>
        </div>
      </Modal>
      <Modal open={options !== null} onClose={() => finish(false)} title={options?.title} maxWidth="max-w-sm">
        {options?.message && <p className="text-sm text-muted-foreground">{options.message}</p>}
        <div className="flex justify-end gap-2 mt-5">
          <Button variant="outline" onClick={() => finish(false)}>{options?.cancelLabel ?? "Voltar"}</Button>
          <Button variant={options?.danger ? "danger" : "primary"} onClick={() => finish(true)}>{options?.confirmLabel ?? "Confirmar"}</Button>
        </div>
      </Modal>
    </Ctx.Provider>
  );
}
