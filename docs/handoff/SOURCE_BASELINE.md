# Proveniência e evidências da versão de origem

| Item | Referência verificada |
|---|---|
| Origem pública (somente leitura) | https://github.com/leandrosilveiradepaula/crm-infodive |
| Main certificada | 5e3bf3dfcabba6200f02e53ffef0bce919e92675 |
| Árvore Git | de0085db57c53d0f7a324b656c4ce8f219e76be6 |
| Candidato anterior ao merge | 611a0a983fc66ffd1896f74382dfa51f083b1ede |
| Última PR | https://github.com/leandrosilveiradepaula/crm-infodive/pull/225 |
| CI aprovado | https://github.com/leandrosilveiradepaula/crm-infodive/actions/runs/45987632202 |
| QA autenticado isolado aprovado | https://github.com/leandrosilveiradepaula/crm-infodive/actions/runs/45987632206 |

O squash merge em 27/11/2026 às 12:16:02 UTC preservou a árvore testada. CI: 509/509 testes, 43 suítes, TypeScript, build, quatro combinações de axe sintético, 16 páginas PDF em duas variantes de identidade, 171 módulos protegidos, zero ocorrências nas sete categorias de dívida visual monitoradas. QA: 458 verificações autenticadas + 33 complementares; quatro perfis, dois tenants fictícios, 22 rotas administrativas e interfaces complementares, 355 PNGs. A revisão visual foi feita por montagens e recortes, não inspeção individual de todos os arquivos. Workflow de aceite remoto 45990999849 skipped.

Jornadas comprovadas: criar empresa/contato/lead/oportunidade/atividade, vínculos persistidos, salvar e reabrir rascunho, transição de pedido com valor preservado, segregação entre organizações, acesso negado a editor alheio, proposta pública e portal, recibos de visualização, estados de erro/ausência/carregamento. Não é certificação de produção, assinatura real, envio de e-mail, faturamento com upload, conversão oportunidade-venda, integrações externas ou replay completo das migrations. Não houve aceite visual pessoal do proprietário.

## Leitura de referência no SHA fixado

- AGENTS.md, MEMORY.md, docs/codex/CURRENT_TASK.md (histórico; não herdar autorizações).
- src/design-system/tokens.css e README.md; docs/ux/DESIGN_SYSTEM_MIGRATION.md, CLINIA_VISUAL_CONTRACT.md, UX_RECOVERY_PLAN.md, FINAL_INTEGRATED_UX_AUDIT.md, PRODUCT_READINESS_AUDIT.md.
- scripts/audit-reusable-base.mjs; test/e2e/run-authenticated-smoke.mjs, run-product-journeys.mjs, local-qa/; workflows crm-validation.yml e crm-b4-local-authenticated.yml.

## Portabilidade conhecida — não confundir com certificação

A auditoria estática da origem identificou 1.007 arquivos rastreados, 10 caminhos de revisão/exclusão (incluindo dumps e supabase/.temp), sete fontes vinculadas ao ambiente, 25 arquivos de identidade, 37 nomes de variáveis. Não comprova ausência de segredos. Repetir inventário e revisão de conteúdo, não simplesmente copiar todos os arquivos. Não há .env.example nem supabase/config.toml rastreados na auditoria anterior. 75 migrations, 74 versões distintas: colisão 20240129000060 (add_show_sku_on_proposal e fix_deal_products_schema). Histórico contém DDL destrutivo e desativação de RLS; avaliar estado final em banco novo antes de exposição. Não modificar migrations originais.

## Estado de transição

O destino foi criado privado, e este handoff contém apenas instruções e referências verificadas. A importação do código, saneamento e nova certificação serão conduzidos pelo Claude Code. Não há ambiente hospedado novo ou clone funcional certificado. Nenhuma evidência privada, segredo, dados de cliente ou histórico Git de origem foi transferido.
