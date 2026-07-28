import { ChatOpenAI } from "@langchain/openai";
import { Punk } from "@punktechnologies/sdk";
import { createPunkLangChainConfig } from "@punktechnologies/sdk/langchain";
import { settings } from "./config.js";
import { capturePunkResponseHeaders } from "./runtime-context.js";

const identity = {
  baseUrl: settings.baseUrl,
  apiKey: settings.apiKey,
  app: settings.app,
  agent: settings.agent,
  subject: settings.subject,
};

export const punk = new Punk(identity);

const gatewayConfig = createPunkLangChainConfig(identity);

export const model = new ChatOpenAI({
  model: settings.model,
  temperature: 0,
  ...gatewayConfig,
  configuration: {
    ...(gatewayConfig.configuration ?? {}),
    fetch: capturePunkResponseHeaders,
  },
});
