import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDbClient } from "./lib/db.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(__dirname, "../db/schema.sql");

async function main() {
  console.log("🚀 Conectando ao Supabase (schema: contratos)...");
  const client = await createDbClient();

  try {
    const sql = await fs.readFile(schemaPath, "utf-8");
    console.log("📦 Executando migração db/schema.sql...");
    await client.query(sql);

    const { rows: tables } = await client.query(`
      SELECT table_schema, table_name, table_type
      FROM information_schema.tables
      WHERE table_schema = 'contratos'
      ORDER BY table_type, table_name;
    `);

    const { rows: indexes } = await client.query(`
      SELECT indexname, tablename
      FROM pg_indexes
      WHERE schemaname = 'contratos'
      ORDER BY tablename, indexname;
    `);

    console.log("✅ Migração concluída com sucesso! Objetos no schema 'contratos':");
    console.table(tables);
    console.log("🔎 Índices criados no schema 'contratos':");
    console.table(indexes);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("❌ Erro ao executar migração:", err);
  process.exit(1);
});
