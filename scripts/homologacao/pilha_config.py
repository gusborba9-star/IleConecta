"""Ajusta o config.toml TEMPORÁRIO da pilha local de homologação (fora do repositório): MFA por aplicativo, S3 do Storage e nada além do necessário."""
import re, sys
p = sys.argv[1]; s = open(p).read()
def secao(nome, chave, valor):
    global s
    m = re.search(r"(?ms)^\[" + re.escape(nome) + r"\]\n(.*?)(?=^\[|\Z)", s)
    if not m:
        s += f"\n[{nome}]\n{chave} = {valor}\n"; return
    corpo = m.group(1)
    novo = re.sub(r"(?m)^#?\s*" + re.escape(chave) + r"\s*=.*$", f"{chave} = {valor}", corpo, count=1) if re.search(r"(?m)^#?\s*" + re.escape(chave) + r"\s*=", corpo) else f"{chave} = {valor}\n" + corpo
    s = s[: m.start(1)] + novo + s[m.end(1):]
secao("auth.mfa.totp", "enroll_enabled", "true")
secao("auth.mfa.totp", "verify_enabled", "true")
secao("auth.email", "enable_confirmations", "false")
secao("storage.s3_protocol", "enabled", "true")
secao("edge_runtime", "enabled", "false")
secao("studio", "enabled", "false")
secao("analytics", "enabled", "false")
secao("db.pooler", "enabled", "true")          # só sobe com PILHA_COM_POOLER=1 (pilha_subir.sh): mesmo pooler do hospedado, modo sessão
secao("db.pooler", "pool_mode", '"session"')
open(p, "w").write(s)
