# Inventário sanitizado da importação

Origem: `leandrosilveiradepaula/crm-infodive` @ `5e3bf3dfcabba6200f02e53ffef0bce919e92675` (árvore `de0085db57c53d0f7a324b656c4ce8f219e76be6`), conferidos antes da exportação. Exportação por `git archive` do commit fixado, sem `.git`, histórico, remoto ou credenciais. A origem não foi alterada.

Este inventário lista caminhos e contagens, nunca valores. A varredura foi de conteúdo (JWT, URLs de projetos Supabase, prefixos de chaves conhecidas, chaves privadas, senhas literais, e-mails, CNPJ, telefones, imagens embutidas em base64) e de nomes de arquivo. Não é prova de ausência total de segredos.

## Resultado

| | Arquivos |
|---|---|
| Rastreados na origem | 1.007 |
| Importados sem alteração (commit `import:`) | 619 |
| Excluídos | 388 |

## Excluídos e motivo

| Caminho | Qtd | Motivo |
|---|---|---|
| `scripts/add-commission-deduction.mjs`, `scripts/add-org-to-profiles.mjs`, `scripts/find-org-id.mjs` | 3 | **Chave `service_role` literal do Supabase da origem** (JWT com validade até 2036) e URL do projeto hospedado. Ver "Ação pendente na origem". |
| Demais `scripts/` de manutenção/diagnóstico (`check-*`, `debug-*`, `diag*`, `probe-rpcs`, `test-*`, `theme-replace*`, `standardize-*`, `verify-columns`) | 26 | Utilitários pontuais contra o banco da origem; não usados por `package.json`, CI ou testes. |
| Raiz: `debug_*`, `check_*`, `inspect_*`, `diag_fix_profile`, `final_fix_user`, `fix_user_org`, `create_profile`, `query-supabase`, `analyze_excel`, `remove_dead_code`, `refactor_colors.py`, `test-*.ts`, `test_deal_details.ts` | 27 | Idem. |
| `schema_dump.sql`, `schema_dump_utf8.sql` | 2 | Dumps (vazios na origem); o schema nasce das migrations. |
| `build_log.txt`, `build_log_2.txt`, `eslint_report.txt` | 3 | Artefatos gerados. |
| `supabase/.temp/` | 8 | Metadados do Supabase CLI vinculados ao projeto hospedado (project-ref, pooler-url). |
| `AGENTS.md`, `MEMORY.md`, `README.md`, `docs/codex/` | 5 | Governança da origem; substituída pela deste repositório (não herdar autorizações). |
| `INSTRUCTIONS_OFFICE365.md`, `REPORTE_UI_EXCELENCIA.md` | 2 | Documentos operacionais da origem. |
| `docs/ui/evidence/` | 48 | Capturas e resultados de QA da origem (evidência antiga não vale como nova). |
| `docs/templates/FORMULÁRIO DE PEDIDOS HW Ingram.xlsx` | 1 | **Dados pessoais e cadastrais de terceiros** (nomes, e-mails, telefones, CNPJ) e CNPJ da origem. O fluxo passa a usar modelo fornecido por instalação (`docs/templates/README.md`). |
| `public/assets/logo-infodive.png`, `datacenter-corridor.jpg`, `digital-handshake.jpg` | 3 | Marca e imagens da origem (licença das fotos não verificável). Substituídas por arte neutra gerada. |
| `src/app/debug/` | 1 | Rota de diagnóstico com cliente `service_role`. |
| `.agent/`, `.agents/` | 255 | Skills e workflows de agentes de terceiros; não fazem parte do produto. O único uso em CI (pesquisa "UI UX Pro Max") foi removido. |

## Adaptados após a importação (commits seguintes)

- Identidade: `src/config/brand.ts` concentra nome do produto, assets neutros e identidade por organização (nome, razão social, CNPJ, IE, logo de `app_settings.organization`). Propostas HTML/PDF/DOCX, editor, assistente, visualização, rota de PDF, shell, login, portal e rótulos de vendas não citam mais a origem. `src/components/proposals/pdf/pdfAssetsBase64.ts` (2 MB com logo e fotos da origem embutidos) foi regenerado com a arte neutra.
- Afirmações comerciais da origem (anos de mercado, parcerias oficiais, contratada fixa no modelo de contrato, título "CRM IBM/Lenovo") neutralizadas.
- Valor gravado `billing_entity = 'infodive'` mantido como constante de compatibilidade (`OWN_BILLING_ENTITY_VALUE`): é contrato de dados e constraint de banco. Só o rótulo visível mudou para "Próprio".
- Lane de QA hospedado (`crm-b4-authenticated.yml`, `prepare-qa-preview.mjs`, `provision-qa-auth.mjs`) não aponta mais para o projeto Vercel/Supabase da origem: valores aprovados vêm de variáveis do repositório e falham fechados quando ausentes. A lane fica desligada até existir ambiente hospedado próprio autorizado.
- Comentários dos SQL de QA não citam mais o projeto QA hospedado da origem.

## Variáveis de ambiente (somente nomes)

Aplicação: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `NEXT_PUBLIC_SITE_URL`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `GEMINI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `DISTRIBUTOR_ORDER_TEMPLATE_PATH` (ver `.env.example`, só placeholders). QA/CI: `CRM_E2E_*`, `CRM_B4_*`, `CRM_QA_APPROVED_*`, `VISUAL_*`, `CHROME_PATH`, `PLAYWRIGHT_CORE_PATH`, `CRM_QA_AXE_MIN_PATH`, `CRM_PROPOSAL_EVIDENCE_DIR`. Citadas na origem e sem uso no código: `DATABASE_URL`, `API_SECRET`, `NUXT_PUBLIC_API_BASE`.

## Pendências de genericização (fase futura, fora deste bloco)

O produto importado é um CRM de revenda de TI: catálogo e prompts de IA orientados a IBM/Lenovo, fluxo de pedido a distribuidor, opções de interesse de leads com produtos específicos. Isso é comportamento de negócio preservado nesta fase, não identidade da empresa. Tornar esses vocabulários configuráveis por organização é trabalho da fase de especialização.

## Ação pendente na origem (responsabilidade do proprietário)

O repositório de origem é público e a chave `service_role` está no histórico Git. Recomenda-se rotacionar as chaves do projeto Supabase da origem e avaliar torná-lo privado. A plataforma não depende dessa chave.
