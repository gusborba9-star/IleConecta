import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card } from "@/components/base";
import PostCard from "@/components/feed/PostCard";
import { useApp } from "@/contexts/AppContext";
import { useSavedPosts } from "@/lib/postSaves";

const PAGE = 20;
/** Publicações que a pessoa guardou. Só ela vê esta lista; o que a casa apagou sai sozinho. */
export default function Saved() {
  const { currentUser, posts, ensurePosts } = useApp();
  const ids = useSavedPosts(currentUser?.id);
  const [n, setN] = useState(PAGE);
  const [ready, setReady] = useState(false);
  const shown = (ids ?? []).slice(0, n), key = shown.join();
  useEffect(() => {
    if (ids === null) return;
    let alive = true;
    void ensurePosts(key ? key.split(",") : []).then(() => alive && setReady(true));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ids === null]);
  const list = shown.map((id) => posts.find((p) => p.id === id)).filter((p) => p !== undefined);
  return (
    <div className="space-y-4 pb-16 lg:pb-4">
      <div><h1 className="font-display text-2xl font-bold">Salvos</h1><p className="text-sm text-muted-foreground">Só você vê esta lista.</p></div>
      {!ready ? <p role="status" className="text-sm text-muted-foreground">Carregando…</p>
        : list.length === 0 ? <Card className="p-6 text-center text-sm text-muted-foreground">Nada salvo ainda. Toque em Salvar numa publicação para achar depois. <Link to="/comunidade" className="font-semibold text-primary underline">Ir para a Comunidade</Link></Card>
        : list.map((p) => <PostCard key={p.id} post={p} />)}
      {(ids?.length ?? 0) > n && <Button variant="outline" onClick={() => setN((x) => x + PAGE)}>Mostrar mais</Button>}
    </div>
  );
}
