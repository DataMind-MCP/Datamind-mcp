/**
 * Test-only fixtures taken from the examples of the frozen REST contract
 * (docs/contracts/rest-api-contract.json). They are illustrative contract
 * examples, never used by production code.
 */
import contract from '../../../docs/contracts/rest-api-contract.json';

export interface ContractExample {
  readonly name: string;
  readonly role?: string;
  readonly data: unknown;
}

interface ContractEndpoint {
  readonly method: string;
  readonly path: string;
  readonly roles: readonly string[];
  readonly examples?: readonly ContractExample[];
}

export const REST_CONTRACT = contract as unknown as {
  readonly version: string;
  readonly endpoints: Readonly<Record<string, ContractEndpoint>>;
  readonly errors: Readonly<Record<string, unknown>>;
};

export function endpoint(name: string): ContractEndpoint {
  const found = Object.entries(REST_CONTRACT.endpoints).find(([key]) => key === name)?.[1];
  if (!found) throw new Error(`unknown contract endpoint ${name}`);
  return found;
}

/** `data` of one contract example, deep-copied so a test cannot change the next one. */
export function exampleData(name: string, index = 0): unknown {
  const example = endpoint(name).examples?.at(index);
  if (!example) throw new Error(`contract endpoint ${name} has no example ${index}`);
  return structuredClone(example.data);
}
