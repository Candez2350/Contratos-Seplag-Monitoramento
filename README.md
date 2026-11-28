# SEPLAG-RJ — Monitoramento de Contratos & Catalogação DOERJ

Sistema full-stack em **Next.js (App Router + TypeScript + Tailwind CSS)** hospedável na **Vercel**, integrado ao **Supabase (PostgreSQL)** exclusivamente no schema dedicado **`contratos`**, com coletor e classificador de atos oficiais do **DOERJ (IOERJ)** executados via scripts Node.js fora do limite de timeout serverless.

## Arquitetura & Estrutura

- **`db/schema.sql`**: DDL completo e exclusivo no schema `contratos`:
  - `contratos.contratos` (constraint única `(processo, contrato)` e trigger de sincronização de `status_vigencia` e `updated_at`)
  - `contratos.publicacoes_doerj` (índice único idempotente `(processo, hash_conteudo)` com `SHA-256`)
  - `contratos.vw_resumo_contratos` (view consolidada calculando dias restantes, status de vigência em `America/Sao_Paulo`, indicador de prorrogação e contadores de aditivos/apostilamentos)
- **`scripts/migrate.mjs`**: Aplica `db/schema.sql` no Supabase.
- **`scripts/ingest.mjs`**: Ingestão fiel da aba `Planilha1` de `SEPLAG - Contratos.xlsx`, preservando a máscara visual `mm/yyyy` em datas seriais do Excel e strings literais (ex.: `19/2022`, `SECC Nº 010/2026`), com *upsert* idempotente que preserva `termino_atualizado` prorrogado por aditivo.
- **`scripts/scraper-ioerj.mjs`**: Coletor DOERJ no portal `busca_do.php` do IOERJ com isolamento do texto integral da matéria por `Id`, recomposição de matérias entre páginas adjacentes e intervalo de `1.5s–2.7s` entre requisições.
- **`scripts/parser-atos.mjs`**: Classificação determinística (`TERMO_ADITIVO`, `APOSTILAMENTO`, `EXTRATO_CONTRATO`, `OUTROS`), extração de `numero_termo`, `resumo_ato`, `nova_data_termino`, `novo_valor` e vinculação precisa para processos SEI compartilhados (`SEI-120001/001459/2025` e `SEI-150001/005315/2024`).
- **`src/app` & `src/components`**: Painel executivo Next.js App Router pronto para deploy na Vercel.

## Variáveis de Ambiente (Vercel / Local)

Consulte [`.env.example`](./.env.example). Na Vercel (rede IPv4), utilize preferencialmente a URL do **Supavisor Session Pooler** do Supabase em `DATABASE_URL` (com caracteres especiais da senha codificados, ex.: `&` -> `%26`).

```bash
npm run db:migrate      # Cria/atualiza schema 'contratos', tabelas, índices e view
npm run db:ingest       # Ingere 'SEPLAG - Contratos.xlsx' de forma idempotente
npm run scraper:pilot   # Coleta piloto nos 3 processos inicialmente vencidos
npm run scraper:all     # Coleta completa para todos os processos SEI únicos
npm run parser:reprocess # Reprocessa classificação e vinculação sobre o acervo salvo
npm run dev             # Inicia o painel localmente
npm run build           # Valida build de produção para Vercel
```
