import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/base";
import { supabase } from "@/lib/supabase";
import { cleanCode, VERIFY_MSG, verifyAny } from "@/lib/mfaCore.js";

/** Campo do código de 6 números. Aceita o código de qualquer um dos aplicativos cadastrados. `factorId` = confirmar um cadastro novo. */
export default function MfaChallenge({ factorId, label = "Confirmar", onDone, onCancel }: { factorId?: string; label?: string; onDone: () => void | Promise<void>; onCancel?: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!supabase || busy) return;
    const c = cleanCode(code);
    if (!c) return void toast.error("Digite os 6 números do aplicativo.");
    const sb = supabase;
    setBusy(true);
    try {
      const factors = factorId ? [{ id: factorId, status: "verified" }] : ((await sb.auth.mfa.listFactors()).data?.totp ?? []);
      const r = await verifyAny(factors, c, async (id, x) => (await sb.auth.mfa.challengeAndVerify({ factorId: id, code: x })).error);
      if (r !== "ok") return void toast.error(VERIFY_MSG[r]);
      setCode("");
      await onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <input aria-label="Código de 6 números" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="border rounded px-3 py-2 w-40 min-h-11 text-base tracking-widest bg-background" placeholder="000000" />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy ? "Conferindo…" : label}</Button>
        {onCancel && <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={busy}>Cancelar</Button>}
      </div>
    </form>
  );
}
