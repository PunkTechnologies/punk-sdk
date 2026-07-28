import { Punk } from "./index.js";
import type { ChatParams, PunkClientConfigOptions, PunkOpenAIConfig, PunkOptions } from "./index.js";

export type PunkOpenRouterConfigOptions = PunkOptions & PunkClientConfigOptions;

export function createPunkOpenRouterConfig(opts: PunkOpenRouterConfigOptions = {}): PunkOpenAIConfig {
  const punk = new Punk(opts);
  return punk.openAIConfig(opts);
}

export function openRouterModel(model: string): string {
  const trimmed = model.trim();
  if (trimmed.length === 0) {
    throw new Error("OpenRouter model id must be a non-empty string");
  }
  if (trimmed.startsWith("openrouter:")) return trimmed;
  if (!trimmed.includes("/")) {
    throw new Error("OpenRouter model id must be a provider/model slug");
  }
  return `openrouter:${trimmed}`;
}

export function openRouterChat(params: Omit<ChatParams, "model"> & { model: string }): ChatParams {
  return { ...params, model: openRouterModel(params.model) };
}

export { Punk };
export type { PunkOpenAIConfig };
