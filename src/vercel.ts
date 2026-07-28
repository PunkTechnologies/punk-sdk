import { Punk } from "./index.js";
import type {
  PunkClientConfigOptions,
  PunkOptions,
  PunkVercelOpenAICompatibleConfig,
} from "./index.js";

export type PunkVercelAIConfigOptions = PunkOptions & PunkClientConfigOptions;

export function createPunkVercelAIConfig(
  opts: PunkVercelAIConfigOptions = {},
): PunkVercelOpenAICompatibleConfig {
  const punk = new Punk(opts);
  return punk.vercelAIConfig(opts);
}

export const createPunkOpenAICompatibleConfig = createPunkVercelAIConfig;

export { Punk };
export type { PunkVercelOpenAICompatibleConfig };
