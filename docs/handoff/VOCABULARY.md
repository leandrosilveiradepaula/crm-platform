# Vocabulário do negócio por organização

Bloco seguinte à importação (PR #1). Objetivo: o CRM importado falava a língua de uma revenda de TI (hardware, software, licenças, distribuidor, part number, IBM/Lenovo). A plataforma precisa servir qualquer empresa B2B, então os termos visíveis desse tipo passam a vir de um vocabulário configurável por organização.

## Como funciona

- Fonte única: `src/config/vocabulary.ts`. Dois modelos: **Genérico** (padrão de toda organização nova ou sem configuração) e **Revenda de TI** (reproduz os termos da origem).
- Cada organização escolhe o modelo e pode sobrescrever qualquer termo em **Configurações → Vocabulário**. O valor é gravado em `app_settings` com a chave `vocabulary` (`{ preset, overrides }`), na mesma tabela, unicidade `(organization_id, key)` e RLS de isolamento já existentes. Nenhuma migration nova.
- Gravação: `saveVocabularySettings` exige `requireAuditedAdminAction('vocabulary.save')`, mapeado para a permissão `settings:manage_organization` (mesma da identidade da organização). Leitura: sessão autenticada da própria organização. A entrada é saneada no servidor (`sanitizeVocabularySettings`): só modelos e chaves conhecidos, texto sem caracteres de controle, até 80 caracteres, sobrescritas iguais ao modelo descartadas.
- Entrega: o layout do painel resolve o vocabulário no servidor e o injeta via `VocabularyProvider` (`useVocabulary()`); a rota de PDF de proposta e a rota pública da proposta resolvem pelo `organization_id` da proposta. Proposta pública recebe apenas rótulos.

## O que muda e o que não muda

Mudam apenas rótulos. Ficam iguais, por compatibilidade com dados e regras:

| Valor armazenado / regra | Exibição |
|---|---|
| Chaves de linha de produto `hardware`, `software`, `service`, `support` e chaves de comissão | Rótulos da linha (ex.: Produtos / Licenças e assinaturas) |
| `accounts.relationship_type` = `Distribuidor`, `Fabricante` | `supplier`, `manufacturer` |
| Status de pedido `distribuidor_pagou` | "<supplier> pagou" |
| Tipos de ativo `hardware`, `software_license`, `cloud_subscription` | Tipos do vocabulário |
| `billing_type` `direct` / `indirect`, `billing_entity` | Faturamento próprio / pelo parceiro |
| Classificação de produtos (`src/utils/productClassification.ts`) e mapa de categorias da comissão | Inalterados |

As categorias sugeridas no catálogo e nas linhas da oportunidade são, em todos os modelos, valores que a classificação e a calculadora de comissão já entendiam (`Produto`, `Licenciamento`, `Serviço`, `Hardware`, `Software`, `Suporte`). Trocar de modelo nunca muda a página da proposta nem a regra de comissão em que um produto cai. Isso é verificado em `test/platform-vocabulary.test.ts`.

No modelo genérico o termo do parceiro de canal continua "Distribuidor", porque "Fornecedor" já é outro tipo de relacionamento de empresa e os dois precisam continuar distinguíveis em listas e filtros.

## Telas cobertas

Catálogo (formulário, tabela, filtros), oportunidade (linha de produto, faturamento, parceiros, busca no catálogo, tabela de detalhes, importação), assistente de ganho e pedido ao parceiro, empresas (tipo, filtro, detalhes, tabela), pós-venda (itens do cliente, contratos), passagem técnica e termo de aceite, vendas (pedidos, painel, comissões, lista e detalhe), metas e simulador de comissão, leads (interesse principal), Configurações, propostas web, editor, assistente, DOCX, PDF e proposta pública.

## Limpezas de identidade de terceiros feitas junto

- "IBM Watson AI" virou "Assistente IA" (o assistente usa a integração de IA configurada, não Watson). Seletores do QA autenticado atualizados.
- Linha do tempo da oportunidade (`SmartTimeline`) exibia conversas fictícias com nome de pessoa real e proposta Lenovo em toda oportunidade. Agora começa vazia.
- Cartão do pipeline coloria o responsável por um nome fixo de pessoa. Agora usa a mesma cor para todos.
- Personas de prompts de IA sem marcas (IBM/Lenovo/Dell); textos padrão de diferenciais e objetivos neutros; assunto da automação padrão e dados de demonstração sem marcas.
- Formulário de pedido ao distribuidor: textos sem "Ingram"; o modelo continua fornecido pela instalação (`docs/templates/README.md`).

## Pendências conhecidas (não tratadas neste bloco)

- `ProductSearch` mostra estoque de um serviço simulado (`src/services/distributorConnect.ts` devolve valores aleatórios). É uma integração não real herdada da origem; precisa de decisão de produto (remover ou ligar a uma integração real).
- `ProposalInvestmentPage` mostra validade fixa "25 de março de 2025" no estudo de preços web, em vez da validade editável usada no PDF.
- Prompts de IA de proposta e de especificações ainda usam exemplos de TI (Storage, Spectrum Control, Windows Server). A extração de produtos sugere categorias Hardware/Software, que continuam válidas na classificação.
- Cartões de integração `ibm_cloud` e `lenovo` só aparecem se a organização tiver essas linhas na tabela de integrações (não há semente). Mantidos como exibição de dados existentes.
- A proposta pública ainda usa a identidade padrão da plataforma (não carrega a marca da organização); agora carrega o vocabulário.
- Heurística de modelo de proposta e títulos com IBM (`useProposalIntelligence`) só se aplica no modelo Revenda de TI.
