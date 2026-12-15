/**
 * @file An in-memory vault for tests that index real note text.
 */

import { TFile } from 'obsidian';

export class FakeVault {
  private notes = new Map<string, string>();
  private stored = new Map<string, string>();
  private listeners = new Map<string, (...args: unknown[]) => unknown>();

  configDir = '/mock/config';
  adapter = {
    exists: (path: string) => Promise.resolve(this.stored.has(path)),
    read: (path: string) => Promise.resolve(this.stored.get(path) ?? ''),
    write: (path: string, data: string) => {
      this.stored.set(path, data);
      return Promise.resolve();
    },
    mkdir: () => Promise.resolve(),
    remove: (path: string) => {
      this.stored.delete(path);
      return Promise.resolve();
    }
  };

  constructor(notes: Record<string, string>) {
    for (const [path, content] of Object.entries(notes)) {
      this.notes.set(path, content);
    }
  }

  file(path: string): TFile {
    const name = path.split('/').pop() ?? path;
    const dot = name.lastIndexOf('.');
    return Object.assign(new TFile(), {
      path,
      name,
      basename: dot === -1 ? name : name.slice(0, dot),
      extension: dot === -1 ? '' : name.slice(dot + 1),
      stat: { ctime: 0, mtime: 0, size: (this.notes.get(path) ?? '').length }
    });
  }

  getMarkdownFiles(): TFile[] {
    return Array.from(this.notes.keys()).map(path => this.file(path));
  }

  getAbstractFileByPath(path: string): TFile | null {
    return this.notes.has(path) ? this.file(path) : null;
  }

  cachedRead(file: TFile): Promise<string> {
    return Promise.resolve(this.notes.get(file.path) ?? '');
  }

  /** What the plugin indexes for a note: its name followed by its content */
  indexedText(path: string): string {
    return `${this.file(path).basename} ${this.notes.get(path) ?? ''}`;
  }

  set(path: string, content: string): void {
    this.notes.set(path, content);
  }

  delete(path: string): void {
    this.notes.delete(path);
  }

  rename(oldPath: string, newPath: string): void {
    this.notes.set(newPath, this.notes.get(oldPath) ?? '');
    this.notes.delete(oldPath);
  }

  snapshot(): Record<string, string> {
    return Object.fromEntries(this.notes);
  }

  /** Obsidian's vault.on: the plugin registers its handlers here */
  on(event: string, listener: (...args: unknown[]) => unknown): { event: string } {
    this.listeners.set(event, listener);
    return { event };
  }

  /** Deliver an event to the handler the plugin registered for it */
  emit(event: string, ...args: unknown[]): void {
    const listener = this.listeners.get(event);
    if (!listener) {
      throw new Error(`No handler registered for vault event "${event}"`);
    }
    listener(...args);
  }
}

/** Four notes about solar power, in decreasing likeness to solar.md, and one about bread */
export const SOLAR_NOTES = {
  'solar.md': 'solar panel installation roof inverter battery storage wiring permit',
  'rooftop.md': 'solar panel installation roof inverter battery storage wiring',
  'inverter.md': 'solar panel roof inverter battery',
  'garden.md': 'solar lamp garden path',
  'bread.md': 'sourdough bread flour yeast oven'
};
