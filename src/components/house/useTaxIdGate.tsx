import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Input, Label } from "@/components/base";
import { fetchTaxIdStatus, saveTaxId } from "@/lib/taxId";
import { formatTaxIdInput, taxIdKind } from "@/lib/taxIdCore";

/**
 * Contratar plano pago ou vaga extra exige o CPF ou CNPJ da casa. Em vez de recusar e mandar procurar o campo em outra aba,
 * a própria contratação pede o documento (só na primeira vez) e guarda antes de abrir o pagamento.
 */
export function useTaxIdGate(): { field: ReactNode; ensure: () => Promise<boolean> } {
  const [missing, setMissing] = useState(false);
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);
  useEffect(() => {
    let alive = true;
    void fetchTaxIdStatus().then((s) => alive && setMissing(Boolean(s?.hasHouse && !s.set)));
    return () => { alive = false; };
  }, []);

  const ensure = async () => {
    if (!missing) return true;
    if (!taxIdKind(value)) {
      setWrong(true);
      document.getElementById("taxid-contratar")?.focus();
      return false;
    }
    const error = await saveTaxId(value);
    if (error) { toast.error(error); return false; }
    setMissing(false);
    return true;
  };

  const field = !missing ? null : (
    <div className="mt-3 max-w-sm">
      <Label htmlFor="taxid-contratar">CPF ou CNPJ da casa</Label>
      <Input id="taxid-contratar" autoCapitalize="characters" autoComplete="off" value={value} aria-invalid={wrong || undefined} aria-describedby="taxid-contratar-nota"
        onChange={(e) => { setWrong(false); setValue(formatTaxIdInput(e.target.value)); }} placeholder="000.000.000-00 ou 00.000.000/0000-00" />
      {wrong && <p role="alert" className="text-sm text-[hsl(var(--danger))] mt-1">Informe um CPF ou CNPJ válido para contratar.</p>}
      <p id="taxid-contratar-nota" className="text-xs text-muted-foreground mt-1">Pedido só nesta primeira contratação, para a cobrança e as obrigações fiscais. Fica criptografado e não aparece em nenhuma página.</p>
    </div>
  );
  return { field, ensure };
}
