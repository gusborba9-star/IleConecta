import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button, Card, Input, Label } from "@/components/base";
import { useApp } from "@/contexts/AppContext";
import PasswordInput from "@/components/base/PasswordInput";
import { GoldMark, LogoMark } from "@/components/brand/Logo";
import { toast } from "sonner";
import { returnTo } from "@/lib/returnTo";
import Footer from "@/components/layout/Footer";
import { dayPeriodGreeting, welcomeName } from "@/lib/greeting";

export default function Login() {
  const { login, currentUser, isRemoteAuth, authReady } = useApp();
  const [email, setEmail] = useState(isRemoteAuth ? "" : "mari@cliente.app");
  const [password, setPassword] = useState(isRemoteAuth ? "" : "123456");
  const [loading, setLoading] = useState(false);
  const nav = useNavigate();
  const location = useLocation();
  const back = returnTo(location.state);

  useEffect(() => {
    if (currentUser) nav(back, { replace: true });
  }, [currentUser, nav, back]);

  if (currentUser || !authReady) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    try {
      const result = await login(email, password);
      if (result.ok) {
        toast.success(result.user ? `Boas-vindas, ${welcomeName(result.user.name, result.user.type !== "personal")}!` : "Boas-vindas!", { description: `${dayPeriodGreeting()}.` });
        nav(back);
      } else {
        toast.error(result.error);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
    <main className="flex-1 grid lg:grid-cols-2">
      <div className="relative hidden lg:block overflow-hidden">
        <div className="absolute inset-0" style={{ background: "radial-gradient(120% 90% at 20% 10%, #1B6A50 0%, #0E3B2C 48%, #07231A 100%)" }} />
        <div className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: "radial-gradient(circle at 1px 1px, #F4DC92 1px, transparent 0)", backgroundSize: "28px 28px" }} />
        <GoldMark size={620} ring className="absolute -right-32 -top-24 opacity-[0.14] pointer-events-none" />
        <div className="absolute inset-x-0 bottom-0 h-1 bg-gradient-to-r from-transparent via-gold to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-10 text-white">
          <div className="max-w-md space-y-3">
            <GoldMark size={150} ring className="mb-4" />
            <div className="text-xs tracking-[0.3em] uppercase text-gold">Ilê Conecta</div>
            <h1 className="font-display font-bold text-4xl leading-tight">Aproximando caminhos, respeitando tradições.</h1>
            <p className="text-white/80">
              Descubra casas, participe de rituais e encontros, converse pelo chat e conecte-se em um só lugar, com sigilo e segurança.
            </p>
          </div>
        </div>
      </div>
      <div className="flex flex-col lg:items-center lg:justify-center bg-background">
        <div className="relative lg:hidden overflow-hidden px-6 pt-10 pb-14 text-center text-white" style={{ background: "linear-gradient(160deg, #14543F 0%, #0F3B2D 100%)" }}>
          <GoldMark size={260} className="absolute -right-16 -top-12 opacity-[0.12] pointer-events-none" />
          <div className="relative flex flex-col items-center gap-2">
            <GoldMark size={104} ring />
            <div className="font-display font-bold text-3xl">Ilê Conecta</div>
            <p className="text-sm text-white/85 max-w-xs">Aproximando caminhos, respeitando tradições.</p>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-7 rounded-t-[28px] bg-background" />
        </div>
        <div className="flex-1 w-full flex items-start lg:items-center justify-center px-5 pb-8 lg:p-12">
        <Card className="w-full max-w-md p-6 sm:p-8 lg:shadow-altar">
          <div className="hidden lg:flex items-center gap-3 mb-6">
            <LogoMark size={48} />
            <div>
              <div className="font-display font-bold text-xl">Ilê Conecta</div>
              <div className="text-xs text-muted-foreground">Entre com sua conta</div>
            </div>
          </div>
          <h1 className="lg:hidden font-display font-bold text-2xl mb-4">Entrar</h1>
          <form onSubmit={submit} className="space-y-4">
            <div>
              <Label htmlFor="login-email">E-mail</Label>
              <Input id="login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="login-password">Senha</Label>
              <PasswordInput id="login-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              {isRemoteAuth && (
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  <Link to="/recuperar-senha" className="text-xs text-primary font-semibold hover:underline">Esqueci a senha</Link>
                  <Link to="/recuperar-acesso" className="text-xs text-primary font-semibold hover:underline">Perdi o acesso à minha conta</Link>
                </div>
              )}
            </div>
            <Button className="w-full" size="lg" type="submit" disabled={loading}>{loading ? "Entrando…" : "Entrar"}</Button>
          </form>

          <div className="altar-divider my-6 rounded" />

          <div className="text-sm text-muted-foreground">
            Ainda não tem conta?{" "}
            <Link to="/register" state={{ from: back }} className="text-primary font-semibold hover:underline">Criar agora</Link>
          </div>
          <div className="mt-2 text-sm text-muted-foreground">
            Só quer conhecer?{" "}
            <Link to="/explorar" className="text-primary font-semibold hover:underline">Ver as casas sem entrar</Link>
          </div>

          {!isRemoteAuth && (
            <>
          <div className="mt-5 p-3 rounded-xl border border-amber-300/60 bg-amber-50 text-xs text-amber-950 dark:bg-amber-950/30 dark:text-amber-100 space-y-1">
            <div className="font-semibold">Ambiente de demonstração</div>
            <div>Use apenas dados fictícios. As contas e senhas são locais neste navegador; não informe credenciais reais.</div>
          </div>
          <div className="mt-3 p-3 rounded-xl bg-muted text-xs text-muted-foreground space-y-1">
            <div className="font-semibold text-foreground">Contas de demonstração</div>
            <div>Cliente · mari@cliente.app · 123456</div>
            <div>Casa · oxum@ile.app · 123456</div>
          </div>
            </>
          )}
        </Card>
        </div>
      </div>
    </main>
    <Footer />
    </div>
  );
}
