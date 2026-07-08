import { Punk } from "./index";
import type { PunkAnthropicConfig, PunkClientConfigOptions, PunkOptions } from "./index";

export type PunkAnthropicConfigOptions = PunkOptions & PunkClientConfigOptions;

export function createPunkAnthropicConfig(opts: PunkAnthropicConfigOptions = {}): PunkAnthropicConfig {
  const punk = new Punk(opts);
  return punk.anthropicConfig(opts);
}

export { Punk };
export type { PunkAnthropicConfig };
