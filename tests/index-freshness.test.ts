/**
 * @file The index must follow the vault.
 *
 * The invariant: after a note is deleted, renamed or edited, the provider gives
 * the same answers as a provider built from scratch on the vault as it now is.
 * Anything else means suggestions depend on what happened earlier in the
 * session and only correct themselves when Obsidian restarts.
 */

import { describe, it, expect } from 'vitest';
import { MultiResolutionBloomFilterProvider } from '../src/multi-bloom';
import { FakeVault, SOLAR_NOTES } from './helpers/fake-vault';


async function buildProvider(vault: FakeVault): Promise<MultiResolutionBloomFilterProvider> {
  const provider = new MultiResolutionBloomFilterProvider(vault as never, {
    ngramSizes: [3],
    bloomSizes: [2048],
    hashFunctions: [3],
    similarityThreshold: 0.1,
    maxSuggestions: 2
  });
  await provider.initialize();
  return provider;
}

async function suggestionsFor(provider: MultiResolutionBloomFilterProvider, vault: FakeVault, path: string): Promise<string[]> {
  const files = await provider.getCandidateFiles(vault.file(path));
  return files.map(file => file.path);
}

async function scoresFor(provider: MultiResolutionBloomFilterProvider, vault: FakeVault, path: string): Promise<Record<string, number>> {
  const scores: Record<string, number> = {};
  for (const other of vault.getMarkdownFiles()) {
    if (other.path === path) continue;
    const info = await provider.computeCappedCosineSimilarity(vault.file(path), other);
    scores[other.path] = info.similarity;
  }
  return scores;
}

describe('the index follows the vault', () => {
  it('starts from the suggestions the fixture is built to give', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const provider = await buildProvider(vault);

    expect(await suggestionsFor(provider, vault, 'solar.md')).toEqual(['rooftop.md', 'inverter.md']);
  });

  it('gives a deleted note\'s place to the next best match', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const provider = await buildProvider(vault);

    vault.delete('rooftop.md');
    provider.removeDocument('rooftop.md');

    const fresh = await buildProvider(new FakeVault(vault.snapshot()));
    const suggestions = await suggestionsFor(provider, vault, 'solar.md');

    expect(suggestions).toEqual(await suggestionsFor(fresh, vault, 'solar.md'));
    expect(suggestions).toHaveLength(2);
    expect(suggestions).not.toContain('rooftop.md');
    expect(provider.isFileIndexed(vault.file('rooftop.md'))).toBe(false);
  });

  it('keeps a renamed note in the suggestions under its new path', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const provider = await buildProvider(vault);

    vault.rename('rooftop.md', 'rooftop array.md');
    provider.removeDocument('rooftop.md');
    await provider.processDocument('rooftop array.md', vault.indexedText('rooftop array.md'));

    const fresh = await buildProvider(new FakeVault(vault.snapshot()));

    expect(await suggestionsFor(provider, vault, 'solar.md')).toEqual(await suggestionsFor(fresh, vault, 'solar.md'));
    expect(await suggestionsFor(provider, vault, 'solar.md')).toContain('rooftop array.md');
    expect(await suggestionsFor(provider, vault, 'rooftop array.md')).toEqual(await suggestionsFor(fresh, vault, 'rooftop array.md'));
    expect(await suggestionsFor(provider, vault, 'rooftop array.md')).toContain('solar.md');
  });

  it('scores an edited note on its new content straight away', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const provider = await buildProvider(vault);

    // Read every score once, as opening the note does
    const before = await scoresFor(provider, vault, 'solar.md');
    expect(before['rooftop.md']).toBeGreaterThan(before['bread.md']);

    // The note about solar panels is rewritten into a note about bread
    vault.set('solar.md', 'sourdough bread flour yeast oven starter');
    await provider.processDocument('solar.md', vault.indexedText('solar.md'));

    const fresh = await buildProvider(new FakeVault(vault.snapshot()));
    const after = await scoresFor(provider, vault, 'solar.md');

    expect(after).toEqual(await scoresFor(fresh, vault, 'solar.md'));
    expect(after['bread.md']).toBeGreaterThan(after['rooftop.md']);
  });

  it('does not bring a note back when it is removed while being indexed', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const provider = await buildProvider(vault);

    // Long enough that indexing yields to the UI part-way through
    const longNote = Array.from({ length: 4000 }, (_, i) => `term${i}`).join(' ');
    const indexing = provider.processDocument('draft.md', longNote);
    provider.removeDocument('draft.md');
    await indexing;

    expect(provider.isFileIndexed(vault.file('draft.md'))).toBe(false);
  });

  it('keeps the newer content when a note is indexed twice at once', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const provider = await buildProvider(vault);

    const longNote = Array.from({ length: 4000 }, (_, i) => `term${i}`).join(' ');
    const older = provider.processDocument('solar.md', `${longNote} solar panel roof`);
    const newer = provider.processDocument('solar.md', 'sourdough bread flour yeast oven starter');
    await Promise.all([older, newer]);

    expect(provider.calculateSimilarity('solar.md', 'bread.md')).toBeGreaterThan(provider.calculateSimilarity('solar.md', 'rooftop.md'));
  });

  it('scores a deleted note as unrelated', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const provider = await buildProvider(vault);

    expect(provider.calculateSimilarity('solar.md', 'rooftop.md')).toBeGreaterThan(0);

    provider.removeDocument('rooftop.md');

    expect(provider.calculateSimilarity('solar.md', 'rooftop.md')).toBe(0);
  });
});
