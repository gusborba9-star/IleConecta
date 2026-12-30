import { lazy, Suspense, useEffect, useState } from "react";
import { Modal } from "@/components/base";
import { MFA_EVENT } from "@/lib/mfaCore.js";

const MfaPanel = lazy(() => import("@/components/account/MfaPanel")); // só baixa quando precisa

/** Abre sozinha quando o servidor recusa uma ação por falta do segundo fator: a pessoa confirma ali mesmo, sem perder a tela em que estava. */
export default function MfaDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(MFA_EVENT, on);
    return () => window.removeEventListener(MFA_EVENT, on);
  }, []);
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Confirme que é você" maxWidth="max-w-md">
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Esta ação mexe com dinheiro ou com a administração e pede o segundo fator. Depois de confirmar, repita a ação.</p>
        <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}><MfaPanel onVerified={() => setOpen(false)} /></Suspense>
      </div>
    </Modal>
  );
}
