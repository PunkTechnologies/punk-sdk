import "dotenv/config";

function required(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

export const settings = {
  baseUrl:
    process.env.PUNK_BASE_URL?.trim() ??
    "https://app.punktechnologies.com",
  apiKey: required("PUNK_API_KEY"),
  model: process.env.PUNK_MODEL?.trim() ?? "gpt-4o-mini",
  app: process.env.PUNK_APP?.trim() ?? "langchain_support",
  agent: process.env.PUNK_AGENT?.trim() ?? "resolution_agent",
  subject: process.env.PUNK_SUBJECT?.trim() ?? "customer_42",
};
