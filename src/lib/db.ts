import dns from "node:dns/promises";
import pg, { type QueryResultRow } from "pg";

// Keep PostgreSQL DATE (OID 1082) as 'YYYY-MM-DD' string without timezone shift
pg.types.setTypeParser(1082, (val: string) => val);

declare global {
  var __seplagPgPool: pg.Pool | undefined;
}

async function buildPoolConfig(): Promise<pg.PoolConfig> {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) {
    throw new Error(
      "Variável de ambiente DATABASE_URL não definida. Configure-a no .env.local ou no painel da Vercel."
    );
  }

  const cleaned = rawUrl.trim();
  const match = cleaned.match(
    /^(postgres(?:ql)?):\/\/([^:]+):(.+)@([^:/?]+)(?::(\d+))?\/([^?]+)(\?.*)?$/i
  );

  if (!match) {
    return {
      connectionString: cleaned,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
    };
  }

  const [, protocol, rawUser, rawPass, rawHost, rawPort = "5432", dbName] = match;
  let password = decodeURIComponent(rawPass);
  if (password.startsWith("[") && password.endsWith("]")) {
    password = password.slice(1, -1);
  }

  let user = decodeURIComponent(rawUser);
  let host = rawHost;
  const port = Number(rawPort);

  // Em ambientes IPv4-only (como funções serverless da Vercel), converte automaticamente
  // db.<projectRef>.supabase.co para o Supavisor Session Pooler caso não haja registro A (IPv4)
  const directMatch = host.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
  if (directMatch) {
    const projectRef = directMatch[1];
    let hasIpv4 = false;
    try {
      const records = await dns.resolve4(host);
      hasIpv4 = Array.isArray(records) && records.length > 0;
    } catch {
      hasIpv4 = false;
    }
    if (!hasIpv4) {
      host = process.env.SUPABASE_POOLER_HOST || "aws-0-sa-east-1.pooler.supabase.com";
      if (!user.includes(".")) {
        user = `${user}.${projectRef}`;
      }
    }
  }

  const connectionString = `${protocol}://${encodeURIComponent(user)}:${encodeURIComponent(
    password
  )}@${host}:${port}/${dbName}`;

  return {
    connectionString,
    ssl: { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };
}

async function getPool(): Promise<pg.Pool> {
  if (!global.__seplagPgPool) {
    const config = await buildPoolConfig();
    const pool = new pg.Pool(config);
    pool.on("connect", (client) => {
      void client.query("SET search_path TO contratos, public;");
    });
    global.__seplagPgPool = pool;
  }
  return global.__seplagPgPool;
}

export async function queryContratos<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const pool = await getPool();
  const res = await pool.query<T>(sql, params);
  return res.rows;
}
