function parseAllowlist(value = "") {
  return new Set(value.split(",").map((item) => item.trim()).filter(Boolean));
}

function getProjectConfig(env, project) {
  if (project === "cxrner") {
    return {
      url: env.CXRNER_SUPABASE_URL,
      key: env.CXRNER_SUPABASE_SERVICE_ROLE_KEY,
      tables: parseAllowlist(env.CXRNER_ALLOWED_TABLES)
    };
  }

  if (project === "personal") {
    return {
      url: env.PERSONAL_SUPABASE_URL,
      key: env.PERSONAL_SUPABASE_SERVICE_ROLE_KEY,
      tables: parseAllowlist(env.PERSONAL_ALLOWED_TABLES)
    };
  }

  throw new Error("Unknown database project");
}

/**
 * Read-only table access. A table must be explicitly allowlisted in environment
 * configuration after its schema and intended use have been reviewed.
 * Never pass credentials or raw SQL to the language model.
 */
export async function selectRows(env, project, table, query = {}) {
  const config = getProjectConfig(env, project);
  if (!config.url || !config.key) throw new Error(`${project} database is not configured`);
  if (!config.tables.has(table)) throw new Error("Table is not allowlisted");

  const url = new URL(`/rest/v1/${encodeURIComponent(table)}`, config.url);
  for (const [key, value] of Object.entries(query)) {
    if (typeof value !== "string" || !/^[a-zA-Z0-9_.,*()!:$-]+$/.test(value)) {
      throw new Error("Unsupported query parameter");
    }
    url.searchParams.set(key, value);
  }

  const response = await fetch(url, {
    headers: {
      apikey: config.key,
      authorization: `Bearer ${config.key}`,
      accept: "application/json"
    }
  });

  if (!response.ok) throw new Error(`Supabase read failed: ${response.status}`);
  return response.json();
}

export async function checkProjectConfigured(env, project) {
  const config = getProjectConfig(env, project);
  return Boolean(config.url && config.key);
}
