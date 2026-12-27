// Tudo o que a varredura encontra e é comportamento desejado, com o motivo. Item novo aqui exige justificativa; item que deixou de acontecer reprova a varredura.
/** Argumentos que levam a função até a regra de permissão ("função.parâmetro"). */
export const ARGS = { "report_content.p_table": "posts", "report_content.p_reason": "golpe", "report_moment.p_reason": "golpe", "save_calendar_item.p_kind": "gira", "save_calendar_item.p_time": "20:00", "set_order_modality.p_modality": "presencial", "report_user.p_reason": "spam", "request_refund.p_kind": "pedido", "submit_review.p_kind": "pedido", "open_support_case.p_kind": "outro" };
/** Texto que a pessoa pode ler mesmo sendo de outra conta ("função <- tabela.coluna" ou "tabela <- tabela.coluna"). */
export const LE = {
  "assistant_display_name <- assistants.display_name": "nome público da assistente, mostrado no chat a qualquer cliente",
};
/** Gravação permitida a quem não tem vínculo ("função -> tabela"; "função *" = todas as da função). */
export const ESCREVE = {
  "block_user *": "bloquear qualquer pessoa é direito de quem bloqueia", "follow_house *": "seguir uma casa pública", "member_request_create *": "pedir para ser membro; a casa decide",
  "moment_comment *": "interação em Momento público, com limite", "moment_like *": "interação em Momento público", "moment_view *": "interação em Momento público",
  "open_conversation *": "falar com alguém pela primeira vez; freio da 0253", "report_user *": "denunciar; limite por dia", "report_content *": "denunciar conteúdo público; limite por dia", "report_moment *": "denunciar Momento; limite por dia",
};
/** Função que a varredura não consegue levar até a regra de permissão, com o motivo e onde está provada. */
export const NAO_ALCANCA = { create_booking: "contratar é aberto a qualquer cliente com as condições aceitas; percorrida na jornada 03" };
