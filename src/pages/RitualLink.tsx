import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { Button, Card } from "@/components/base";
import { fetchRitualOwner } from "@/lib/rituals";

/** Endereço de um ritual (link da página pública, de um Momento ou de uma conversa): leva ao cartão dele na casa, onde se reserva. */
export default function RitualLink() {
  const { id = "" } = useParams();
  const [owner, setOwner] = useState<string | null | undefined>(undefined);
  useEffect(() => { let alive = true; setOwner(undefined); void fetchRitualOwner(id).then((o) => alive && setOwner(o)); return () => { alive = false; }; }, [id]);
  if (owner === undefined) return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Carregando…</p>;
  if (owner) return <Navigate to={`/casa/${owner}?aba=rituais&foco=${id}`} replace />;
  return <Card className="p-8 text-center"><h1 className="font-display text-2xl font-bold">Ritual indisponível</h1><p className="mt-1 text-sm text-muted-foreground">Ele foi cancelado, encerrado ou o endereço está errado.</p><Link to="/rituais" className="mt-4 inline-block"><Button>Ver rituais</Button></Link></Card>;
}
