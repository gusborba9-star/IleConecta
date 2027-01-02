import { useNavigate } from "react-router-dom";
import { Button } from "@/components/base";
import { LogoMark } from "@/components/brand/Logo";
import { useApp } from "@/contexts/AppContext";

/** Quem ainda não entrou vai para as casas (página pública); mandar para o início abriria a tela de login. `embutida`: já está dentro do <main> de outro layout. */
export default function NotFound({ embutida = false }: { embutida?: boolean }) {
  const nav = useNavigate();
  const { currentUser } = useApp();
  const conteudo = (
    <div className="flex flex-col items-center">
      <LogoMark size={64} />
      <h1 className="font-display font-bold text-6xl text-primary mt-4">404</h1>
      <p className="text-lg font-semibold mt-2">Página não encontrada</p>
      <p className="text-muted-foreground mt-1 max-w-xs">O endereço pode ter mudado ou ter sido digitado errado.</p>
      <Button className="mt-5" onClick={() => nav(currentUser ? "/" : "/explorar")}>{currentUser ? "Voltar ao início" : "Conhecer as casas"}</Button>
    </div>
  );
  if (embutida) return <div className="min-h-[60vh] grid place-items-center text-center">{conteudo}</div>;
  return (
    <main id="conteudo" tabIndex={-1} className="min-h-screen outline-none grid place-items-center p-6 text-center">{conteudo}</main>
  );
}
