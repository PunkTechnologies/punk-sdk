import { Punk } from "./index";
import type { PunkClientConfigOptions, PunkLangChainConfig, PunkOptions } from "./index";

export type PunkLangChainConfigOptions = PunkOptions & PunkClientConfigOptions;

export function createPunkLangChainConfig(opts: PunkLangChainConfigOptions = {}): PunkLangChainConfig {
  const punk = new Punk(opts);
  return punk.langChainConfig(opts);
}

export { Punk };
export type { PunkLangChainConfig };
