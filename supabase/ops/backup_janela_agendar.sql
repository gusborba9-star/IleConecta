-- FASE CONTÍNUA (só depois do primeiro ensaio aprovado, com autorização própria): abre a janela a cada hora, no minuto 5, por 20 minutos, e fecha o que venceu.
-- O banco não conhece GitHub nem Cloudflare e não guarda token nenhum: quem dispara a cópia (minuto 7) é a vigia, fora daqui.
select cron.schedule('backup-janela-abrir', '5 * * * *', $$select backup_ops.abrir(20, 'agendada')$$);
select cron.schedule('backup-janela-fechar', '*/5 * * * *', $$select backup_ops.fechar_vencidas()$$);
select jobname, schedule, active from cron.job where jobname like 'backup-janela-%' order by 1;
-- Desligar:  select cron.unschedule('backup-janela-abrir'); select cron.unschedule('backup-janela-fechar'); select backup_ops.fechar();
