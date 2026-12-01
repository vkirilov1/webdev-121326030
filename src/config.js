'use strict';

// Variables the app cannot run without. Everything else in .env.example has a fallback:
// PORT (3000), GEMINI_API_KEY (keyword suggestions), MODEL_NAME (a default model),
// NODE_ENV (development), MCP_TOKEN (only the MCP server reads it).
const REQUIRED = ['DATABASE_URL'];

// The names of required variables that are missing or empty.
function missingVariables(env = process.env) {
  return REQUIRED.filter((name) => !env[name] || !env[name].trim());
}

module.exports = { REQUIRED, missingVariables };
