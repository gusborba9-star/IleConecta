// Regressão de 30/12/2026: a tela /seguranca existia sem nenhum caminho no app. Todo tipo de conta real precisa achá-la no menu, uma vez só.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
const js = transformSync(readFileSync(new URL("../src/components/layout/navConfig.ts", import.meta.url), "utf8"), { loader: "ts", format: "esm" }).code.replace(/import\s*\{([^}]*)\}\s*from\s*"lucide-react";/, (_, n) => n.split(",").map((x) => `const ${x.trim()} = null;`).join(""));
const { navGroups } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
test("Segurança da conta está no menu de casa, cliente e equipe; na demonstração, não", () => {
  const n = (o) => navGroups({ userId: "u", ...o }).flatMap((g) => g.items).filter((i) => i.to === "/seguranca").length;
  assert.equal(n({ isHouse: true, isRemoteAuth: true }), 1); assert.equal(n({ isHouse: false, isRemoteAuth: true }), 1); assert.equal(n({ isHouse: false, isRemoteAuth: true, isStaff: true }), 1);
  assert.equal(n({ isHouse: true, isRemoteAuth: false }), 0); assert.equal(n({ isHouse: false, isRemoteAuth: false }), 0);
});
