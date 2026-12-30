import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useApp } from "@/contexts/AppContext";
import { DEFAULT_CONFIG, fetchAdminAccess, fetchIsAdmin, fetchMfaPending, fetchPlatformConfig, type PlatformConfig } from "@/lib/platformConfig";
import { supabase } from "@/lib/supabase";
import { canModule, NO_ACCESS, type AdminAccess } from "@/lib/adminAccessCore";

interface Ctx {
  config: PlatformConfig;
  isAdmin: boolean;
  access: AdminAccess;
  /** A conta é da administração, mas esta sessão ainda não confirmou o segundo fator exigido. */
  mfaPending: boolean;
  /** true se a conta é dona ou tem o módulo ("dono" = só o dono). */
  can: (module: string) => boolean;
  reload: () => Promise<void>;
}

const PlatformConfigContext = createContext<Ctx>({ config: DEFAULT_CONFIG, isAdmin: false, access: NO_ACCESS, mfaPending: false, can: () => false, reload: async () => {} });

export function PlatformConfigProvider({ children }: { children: React.ReactNode }) {
  const { currentUser } = useApp();
  const userId = currentUser?.id;
  const [config, setConfig] = useState<PlatformConfig>(DEFAULT_CONFIG);
  const [isAdmin, setIsAdmin] = useState(false);
  const [access, setAccess] = useState<AdminAccess>(NO_ACCESS);

  const [mfaPending, setMfaPending] = useState(false);
  const [level, setLevel] = useState(0);

  // Confirmou o segundo fator (em qualquer tela): a permissão da administração muda na hora, sem sair e entrar.
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((ev) => { if (ev === "MFA_CHALLENGE_VERIFIED") setLevel((n) => n + 1); });
    return () => data.subscription.unsubscribe();
  }, []);

  const reload = useCallback(async () => {
    setConfig(await fetchPlatformConfig());
  }, []);

  useEffect(() => {
    let alive = true;
    fetchPlatformConfig().then((c) => alive && setConfig(c));
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    let alive = true;
    if (!userId) {
      setIsAdmin(false);
      setAccess(NO_ACCESS);
      setMfaPending(false);
      return;
    }
    void Promise.all([fetchIsAdmin(), fetchAdminAccess()]).then(async ([admin, acc]) => {
      const pending = acc.admin && !admin && (await fetchMfaPending());
      if (!alive) return;
      setIsAdmin(admin);
      setAccess(acc);
      setMfaPending(pending);
    });
    return () => {
      alive = false;
    };
  }, [userId, level]);

  const value = useMemo(() => ({ config, isAdmin, access, mfaPending, can: (m: string) => isAdmin && canModule(access, m), reload }), [config, isAdmin, access, mfaPending, reload]);
  return <PlatformConfigContext.Provider value={value}>{children}</PlatformConfigContext.Provider>;
}

export const usePlatformConfig = () => useContext(PlatformConfigContext);
