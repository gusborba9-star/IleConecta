// RITMO da cópia automática: o único lugar onde a frequência é escolhida. Usam este número a vigia, a cópia, a conferência do GitHub e o ensaio de restauração;
// a agenda do banco (supabase/ops/backup_janela_agendar.sql) tem de acompanhar, e um teste reprova se não acompanhar.
// Por que 3 h no plano Free: cada cópia puxa do banco cerca de 3,4 MB de estrutura mais os dados (medido em 29/12/2026). O Free dá 5 GB de saída por mês para o projeto INTEIRO,
// e passar disso pode tirar o site do ar (402). De hora em hora seriam cerca de 4 GB só de backup; de 3 em 3 h, pouco mais de 1 GB. No Pro (250 GB): voltar a 1.
export const INTERVALO_H = 3;
/** Idade máxima tolerada da última cópia: o intervalo mais meia hora de folga para fila e execução. */
export const LIMITE_MIN = INTERVALO_H * 60 + 30;
/** Hora (UTC) em que há cópia. Divisor de 24, para os horários serem os mesmos todos os dias. */
export const horaDeCopia = (agora) => new Date(agora).getUTCHours() % INTERVALO_H === 0;
