import { Punk } from "./index.js";
import type { PunkClientConfigOptions, PunkOpenAIConfig, PunkOptions } from "./index.js";

export type PunkOpenAIConfigOptions = PunkOptions & PunkClientConfigOptions;

export function createPunkOpenAIConfig(opts: PunkOpenAIConfigOptions = {}): PunkOpenAIConfig {
  const punk = new Punk(opts);
  return punk.openAIConfig(opts);
}

export { Punk };
export type { PunkOpenAIConfig };
