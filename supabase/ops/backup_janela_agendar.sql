-- FASE CONTÍNUA (só depois do primeiro ensaio aprovado, com autorização própria): abre a janela a cada hora, no minuto 5. A cópia encerra a janela assim que lê o banco.
-- No minuto 14 há uma repescagem, que só abre se a janela da hora terminou sem cópia. O fechamento não precisa de agendamento: cada abertura cria a própria guarda.
-- O banco não conhece GitHub nem Cloudflare e não guarda token nenhum: quem dispara a cópia (minutos 7 e 15) é a vigia, fora daqui.
select cron.schedule('backup-janela-abrir', '5 * * * *', $$select backup_ops.abrir(8, 'agendada')$$);
select cron.schedule('backup-janela-repescar', '14 * * * *', $$select backup_ops.repescar()$$);
select jobname, schedule, active from cron.job where jobname like 'backup-janela-%' order by 1;
-- Desligar:  select cron.unschedule('backup-janela-abrir'); select cron.unschedule('backup-janela-repescar'); select backup_ops.fechar();
