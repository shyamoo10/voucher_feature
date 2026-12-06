import { describe, it } from 'vitest';
import { createMemoryVoucherRepository } from '../../src/adapters/db/memory';
import { repositoryContractCases } from '../../src/testing';

describe('in-memory repository — shared contract', () => {
  for (const contractCase of repositoryContractCases) {
    it(contractCase.name, async () => {
      await contractCase.run(() => createMemoryVoucherRepository());
    });
  }
});
