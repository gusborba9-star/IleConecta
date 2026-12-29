// Entrada do Worker. Só o `default` pode sair daqui: a Cloudflare recusa iniciar um Worker cujo arquivo principal exporte número ou texto (visto no motor real em 29/12/2026). As regras ficam em vigia.js.
import vigia from "./vigia.js";
export default vigia;
