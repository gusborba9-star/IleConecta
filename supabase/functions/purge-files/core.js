// Lógica da limpeza de arquivos vencidos, separada da função para poder ser testada com falhas simuladas (sem rede nem Deno).
// Desenho idempotente: o que apagar vem sempre do estado do banco (files_to_purge); remover do armazenamento um arquivo que já não existe não faz nada;
// só depois de removido o banco limpa a referência (files_purged). Falha em qualquer ponto deixa o item para a próxima execução.
export async function runPurge({ rpc, remove, rounds = 5, pageSize = 100 }) {
  let purged = 0;
  let failed = 0;
  for (let round = 0; round < rounds; round++) {
    const { data, error } = await rpc("files_to_purge", { p_limit: pageSize });
    if (error) return { status: 500, body: { error: "consulta_falhou", purged, failed } };
    const items = data ?? [];
    if (items.length === 0) break;

    const done = [];
    const byBucket = new Map();
    for (const it of items) byBucket.set(it.bucket, [...(byBucket.get(it.bucket) ?? []), it]);
    for (const [bucket, list] of byBucket) {
      let rmErr = null;
      try { ({ error: rmErr } = await remove(bucket, list.map((i) => i.path))); } catch (e) { rmErr = e ?? new Error("falha"); }
      if (rmErr) failed += list.length;
      else done.push(...list);
    }
    if (done.length === 0) break; // nada saiu do armazenamento: não insiste hoje
    let n = 0;
    try { ({ data: n } = await rpc("files_purged", { p_items: done })); } catch { n = 0; }
    purged += Number(n ?? 0);
    if (items.length < pageSize) break;
  }
  return { status: 200, body: { purged, failed } };
}
