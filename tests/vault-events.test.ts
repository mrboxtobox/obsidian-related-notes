/**
 * @file Vault events reach the index through the plugin's own handlers.
 *
 * tests/index-freshness.test.ts shows the provider can follow the vault. These
 * show the plugin asks it to: each test changes the vault, delivers the event
 * Obsidian would fire, and reads the related notes the sidebar would show.
 */

import { describe, it, expect, vi } from 'vitest';
import type { TFile } from 'obsidian';
import RelatedNotesPlugin from '../src/main';
import type { RelatedNote } from '../src/core';
import { MultiResolutionBloomFilterProvider } from '../src/multi-bloom';
import { FakeVault, SOLAR_NOTES } from './helpers/fake-vault';

/** The members of the plugin these tests set up and drive, most of them private */
interface PluginInternals {
  app: { vault: FakeVault; workspace: { on: () => object } };
  similarityProvider: MultiResolutionBloomFilterProvider;
  isInitialized: boolean;
  registerEventHandlers(): void;
  getRelatedNotes(file: TFile): Promise<RelatedNote[]>;
}

async function startPlugin(vault: FakeVault) {
  const provider = new MultiResolutionBloomFilterProvider(vault as never, {
    ngramSizes: [3],
    bloomSizes: [2048],
    hashFunctions: [3],
    similarityThreshold: 0.1,
    maxSuggestions: 2
  });
  await provider.initialize();

  // Obsidian constructs the plugin with the app; the stub base class takes nothing
  const PluginClass = RelatedNotesPlugin as unknown as new () => PluginInternals;
  const plugin = new PluginClass();
  plugin.app = { vault, workspace: { on: () => ({}) } };
  plugin.similarityProvider = provider;
  plugin.isInitialized = true;
  plugin.registerEventHandlers();

  const related = async (path: string) =>
    (await plugin.getRelatedNotes(vault.file(path))).map(note => note.file.path);

  return { related };
}

describe('vault events update the related notes', () => {
  it('shows the two closest notes before anything changes', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const { related } = await startPlugin(vault);

    expect(await related('solar.md')).toEqual(['rooftop.md', 'inverter.md']);
  });

  it('replaces a deleted note with the next best match', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const { related } = await startPlugin(vault);

    const deleted = vault.file('rooftop.md');
    vault.delete('rooftop.md');
    vault.emit('delete', deleted);

    expect(await related('solar.md')).toEqual(['inverter.md', 'garden.md']);
  });

  it('keeps a renamed note related under its new path', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const { related } = await startPlugin(vault);

    vault.rename('rooftop.md', 'rooftop array.md');
    vault.emit('rename', vault.file('rooftop array.md'), 'rooftop.md');

    await vi.waitFor(async () => {
      expect(await related('solar.md')).toEqual(['rooftop array.md', 'inverter.md']);
    });
    expect((await related('rooftop array.md'))[0]).toBe('solar.md');
  });

  it('drops a note renamed to something that is not Markdown', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const { related } = await startPlugin(vault);

    vault.rename('rooftop.md', 'rooftop.txt');
    vault.emit('rename', vault.file('rooftop.txt'), 'rooftop.md');

    expect(await related('solar.md')).toEqual(['inverter.md', 'garden.md']);
  });

  it('re-ranks an edited note on its new content', async () => {
    const vault = new FakeVault(SOLAR_NOTES);
    const { related } = await startPlugin(vault);

    // Opening the note computes and caches its scores
    expect((await related('solar.md'))[0]).toBe('rooftop.md');

    vault.set('solar.md', 'sourdough bread flour yeast oven starter');
    vault.emit('modify', vault.file('solar.md'));

    await vi.waitFor(async () => {
      expect((await related('solar.md'))[0]).toBe('bread.md');
    });
  });
});
