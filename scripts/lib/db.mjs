import dns from "node:dns/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");

dotenv.config({ path: path.join(rootDir, ".env.local") });
dotenv.config({ path: path.join(rootDir, ".env") });

// Keep DATE columns (OID 1082) as 'YYYY-MM-DD' strings to avoid timezone drift
pg.types.setTypeParser(1082, (val) => val);

/**
 * Normalizes a Supabase PostgreSQL connection string:
 * - Strips accidental '[...]' around passwords from Supabase dashboard templates
 * - Safely URL-encodes special characters like '&' in passwords
 * - Automatically falls back to Supabase IPv4 Session Pooler if db.<ref>.supabase.co
 *   only resolves to IPv6 on an IPv4-only network (e.g. Vercel / cloud containers).
 */
export async function resolveDatabaseConfig(rawUrl = process.env.DATABASE_URL) {
  if (!rawUrl) {
    throw new Error("DATABASE_URL não configurada no ambiente (.env / .env.local).");
  }

  let cleaned = rawUrl.trim();

  // Parse protocol://user:password@host:port/db manually in case password has unescaped '&' or '[...]'
  const match = cleaned.match(/^(postgres(?:ql)?):\/\/([^:]+):(.+)@([^:/?]+)(?::(\d+))?\/([^?]+)(\?.*)?$/i);
  if (!match) {
    return { connectionString: cleaned, ssl: { rejectUnauthorized: false } };
  }

  const [, protocol, rawUser, rawPass, rawHost, rawPort = "5432", dbName] = match;
  let password = decodeURIComponent(rawPass);
  if (password.startsWith("[") && password.endsWith("]")) {
    password = password.slice(1, -1);
  }

  let user = decodeURIComponent(rawUser);
  let host = rawHost;
  const port = Number(rawPort);

  // Check if host is db.<projectRef>.supabase.co (IPv6-only on Supabase free/pro without IPv4 add-on)
  const directMatch = host.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
  if (directMatch) {
    const projectRef = directMatch[1];
    let hasIpv4 = false;
    try {
      const v4 = await dns.resolve4(host);
      hasIpv4 = Array.isArray(v4) && v4.length > 0;
    } catch {
      hasIpv4 = false;
    }
    if (!hasIpv4) {
      const poolerHost = process.env.SUPABASE_POOLER_HOST || "aws-0-sa-east-1.pooler.supabase.com";
      host = poolerHost;
      if (!user.includes(".")) {
        user = `${user}.${projectRef}`;
      }
    }
  }

  const encodedUrl = `${protocol}://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${dbName}`;
  return {
    connectionString: encodedUrl,
    ssl: { rejectUnauthorized: false },
  };
}

export async function createDbClient() {
  const config = await resolveDatabaseConfig();
  const client = new pg.Client(config);
  await client.connect();
  await client.query("SET search_path TO contratos, public;");
  return client;
}
