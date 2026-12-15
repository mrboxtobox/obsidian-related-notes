/**
 * @file Tests for word-based candidate selector
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { WordBasedCandidateSelector } from '../src/word-index';

describe('WordBasedCandidateSelector', () => {
  let selector: WordBasedCandidateSelector;

  beforeEach(() => {
    selector = new WordBasedCandidateSelector();
  });

  describe('Basic Operations', () => {
    it('should initialize empty', () => {
      const stats = selector.getStats();
      expect(stats.totalDocuments).toBe(0);
      expect(stats.totalUniqueWords).toBe(0);
    });

    it('should add documents and track words', () => {
      selector.addDocument('doc1', 'artificial intelligence machine learning');
      selector.addDocument('doc2', 'deep learning neural networks');
      
      const stats = selector.getStats();
      expect(stats.totalDocuments).toBe(2);
      expect(stats.totalUniqueWords).toBeGreaterThan(0);
    });

    it('should check if document is indexed', () => {
      expect(selector.isDocumentIndexed('doc1')).toBe(false);
      
      selector.addDocument('doc1', 'test content');
      expect(selector.isDocumentIndexed('doc1')).toBe(true);
    });

    it('should remove documents', () => {
      selector.addDocument('doc1', 'test content here');
      expect(selector.isDocumentIndexed('doc1')).toBe(true);
      
      selector.removeDocument('doc1');
      expect(selector.isDocumentIndexed('doc1')).toBe(false);
      
      const stats = selector.getStats();
      expect(stats.totalDocuments).toBe(0);
    });
  });

  describe('Fast Candidate Selection', () => {
    beforeEach(() => {
      // Set up test documents with overlapping content
      selector.addDocument('doc1', 'artificial intelligence machine learning deep learning algorithms');
      selector.addDocument('doc2', 'machine learning neural networks deep learning models');
      selector.addDocument('doc3', 'natural language processing text analysis algorithms');
      selector.addDocument('doc4', 'computer vision image processing deep learning');
      selector.addDocument('doc5', 'database systems data management algorithms');
      selector.addDocument('doc6', 'web development frontend backend programming');
    });

    it('should rank every note that shares a word, best match first', () => {
      // doc1 shares "machine", "learning" and "deep" with doc2, "deep" and
      // "learning" with doc4, and only "algorithms" with doc3 and doc5.
      // doc6 shares nothing with it.
      const candidates = selector.getFastCandidates('doc1', 10);

      expect(candidates).toEqual(['doc2', 'doc4', 'doc3', 'doc5']);
    });

    it('should return the same candidates on every call', () => {
      const first = selector.getFastCandidates('doc1', 10);

      for (let i = 0; i < 25; i++) {
        expect(selector.getFastCandidates('doc1', 10)).toEqual(first);
      }
    });

    it('should return empty array for non-existent document', () => {
      const candidates = selector.getFastCandidates('nonexistent', 5);
      expect(candidates).toEqual([]);
    });

    it('should return empty array when no other note shares a word', () => {
      expect(selector.getFastCandidates('doc6', 5)).toEqual([]);
    });

    it('should keep the best matches when maxCandidates cuts the list', () => {
      expect(selector.getFastCandidates('doc1', 2)).toEqual(['doc2', 'doc4']);
    });
  });

  describe('Candidate selection in a large vault', () => {
    // Enough notes that a word's share of the vault is meaningful
    const addMeetingNotes = (count: number) => {
      for (let i = 0; i < count; i++) {
        selector.addDocument(`meeting${i}`, 'weekly meeting agenda budget review');
      }
    };

    it('should index words first seen after many notes are indexed', () => {
      addMeetingNotes(150);
      selector.addDocument('late1', 'weekly meeting agenda zeolite catalyst');
      selector.addDocument('late2', 'budget review zeolite catalyst');

      expect(selector.getDocumentsContainingWord('zeolite').sort()).toEqual(['late1', 'late2']);
      expect(selector.getFastCandidates('late1', 1)).toEqual(['late2']);
    });

    it('should rank a note sharing a rare word above notes sharing common words', () => {
      addMeetingNotes(150);
      selector.addDocument('query', 'weekly meeting agenda budget review zeolite');
      selector.addDocument('target', 'zeolite');

      // Every meeting note shares five words with the query, the target shares one
      expect(selector.getFastCandidates('query', 1)).toEqual(['target']);
    });

    it('should not depend on the order notes were indexed in', () => {
      const notes: Array<[string, string]> = [
        ['late1', 'weekly meeting agenda zeolite catalyst'],
        ['late2', 'budget review zeolite catalyst'],
        ['late3', 'catalyst review']
      ];

      addMeetingNotes(150);
      notes.forEach(([path, text]) => selector.addDocument(path, text));
      const lateLast = selector.getFastCandidates('late1', 20);

      const reordered = new WordBasedCandidateSelector();
      notes.forEach(([path, text]) => reordered.addDocument(path, text));
      for (let i = 0; i < 150; i++) {
        reordered.addDocument(`meeting${i}`, 'weekly meeting agenda budget review');
      }

      expect(reordered.getFastCandidates('late1', 20)).toEqual(lateLast);
    });

    it('should keep a note findable after it is indexed again', () => {
      addMeetingNotes(150);
      selector.addDocument('late1', 'weekly meeting agenda zeolite catalyst');
      selector.addDocument('late2', 'budget review zeolite catalyst');

      // A modified note is indexed again with its new content
      selector.addDocument('late1', 'weekly meeting agenda zeolite catalyst pellets');

      expect(selector.getFastCandidates('late1', 1)).toEqual(['late2']);
      expect(selector.getFastCandidates('late2', 1)).toEqual(['late1']);
    });

    it('should find the notes on the same subject across a vault-sized index', () => {
      // 1,500 notes on 75 subjects. Each note is 60% everyday words drawn with a
      // natural-language skew and 40% words specific to its subject.
      let seed = 42;
      const random = () => {
        seed = (seed + 0x6d2b79f5) >>> 0;
        let t = seed;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const makeWord = (prefix: string, index: number) => {
        let letters = '';
        for (let n = index, i = 0; i < 4; i++, n = Math.floor(n / 26)) {
          letters = String.fromCharCode(97 + (n % 26)) + letters;
        }
        return prefix + letters;
      };
      const everydayWords = 5000;
      const everydayWord = () => makeWord('q', Math.floor(Math.pow(everydayWords, random())) - 1);

      const subjects = 75;
      const subjectOf: number[] = [];
      for (let note = 0; note < 1500; note++) {
        const subject = note % subjects;
        subjectOf.push(subject);
        const words: string[] = [];
        for (let i = 0; i < 120; i++) {
          words.push(random() < 0.4 ? makeWord('x', subject * 40 + Math.floor(random() * 40)) : everydayWord());
        }
        selector.addDocument(`note${note}`, words.join(' '));
      }

      let found = 0;
      let expected = 0;
      for (let note = 0; note < 1500; note += 50) {
        const candidates = new Set(selector.getFastCandidates(`note${note}`, 100));
        for (let other = 0; other < 1500; other++) {
          if (other !== note && subjectOf[other] === subjectOf[note]) {
            expected++;
            if (candidates.has(`note${other}`)) found++;
          }
        }
      }

      expect(expected).toBeGreaterThan(500);
      expect(found / expected).toBeGreaterThan(0.95);
    });
  });

  describe('Word-Specific Candidate Selection', () => {
    beforeEach(() => {
      selector.addDocument('doc1', 'machine learning artificial intelligence');
      selector.addDocument('doc2', 'deep learning neural networks');
      selector.addDocument('doc3', 'natural language processing');
      selector.addDocument('doc4', 'machine learning models training');
      selector.addDocument('doc5', 'computer vision algorithms');
    });

    it('should find candidates containing specific words', () => {
      const candidates = selector.getCandidatesForWords('doc1', ['machine', 'learning'], 10);
      
      expect(Array.isArray(candidates)).toBe(true);
      expect(candidates).not.toContain('doc1'); // Should exclude query doc
      
      // Should find doc4 which contains both "machine" and "learning"
      expect(candidates.length).toBeGreaterThan(0);
    });

    it('should respect maxCandidates in word-specific search', () => {
      const candidates = selector.getCandidatesForWords('doc1', ['learning'], 2);
      expect(candidates.length).toBeLessThanOrEqual(2);
    });

    it('should handle empty word list', () => {
      const candidates = selector.getCandidatesForWords('doc1', [], 10);
      expect(candidates).toEqual([]);
    });

    it('should handle non-existent words', () => {
      const candidates = selector.getCandidatesForWords('doc1', ['nonexistentword'], 10);
      expect(candidates).toEqual([]);
    });
  });

  describe('Word Statistics', () => {
    beforeEach(() => {
      selector.addDocument('doc1', 'machine learning algorithm');
      selector.addDocument('doc2', 'machine learning neural network');
      selector.addDocument('doc3', 'deep learning algorithm');
      selector.addDocument('doc4', 'natural language processing');
    });

    it('should get most common words', () => {
      const commonWords = selector.getMostCommonWords(5);
      
      expect(Array.isArray(commonWords)).toBe(true);
      expect(commonWords.length).toBeLessThanOrEqual(5);
      
      // Each entry should be [word, count]
      commonWords.forEach(([word, count]) => {
        expect(typeof word).toBe('string');
        expect(typeof count).toBe('number');
        expect(count).toBeGreaterThan(0);
      });
      
      // Should be sorted by frequency (descending)
      for (let i = 1; i < commonWords.length; i++) {
        expect(commonWords[i][1]).toBeLessThanOrEqual(commonWords[i-1][1]);
      }
    });

    it('should get documents containing specific word', () => {
      // The tokenizer stems "learning" to "learn", so search for the stemmed version
      const docs = selector.getDocumentsContainingWord('learn');
      
      expect(Array.isArray(docs)).toBe(true);
      expect(docs.length).toBeGreaterThan(0);
      
      // Should contain docs that have "learning" (indexed as "learn")
      expect(docs).toContain('doc1');
      expect(docs).toContain('doc2');
      expect(docs).toContain('doc3');
    });

    it('should handle case insensitive word search', () => {
      const docs1 = selector.getDocumentsContainingWord('LEARN');
      const docs2 = selector.getDocumentsContainingWord('learn');
      
      expect(docs1).toEqual(docs2);
    });

    it('should return empty array for non-existent word', () => {
      const docs = selector.getDocumentsContainingWord('nonexistentword');
      expect(docs).toEqual([]);
    });
  });

  describe('Text Processing', () => {
    it('should handle empty text', () => {
      expect(() => selector.addDocument('empty', '')).not.toThrow();
      expect(selector.isDocumentIndexed('empty')).toBe(true);
    });

    it('should handle special characters', () => {
      const text = 'Hello! @#$%^&*() World? Testing... 123';
      expect(() => selector.addDocument('special', text)).not.toThrow();
    });

    it('should handle very long text', () => {
      const longText = 'word '.repeat(10000);
      expect(() => selector.addDocument('long', longText)).not.toThrow();
    });

    it('should handle CJK text', () => {
      const chineseText = '人工智能机器学习深度学习';
      const japaneseText = 'これは日本語のテストです';
      
      expect(() => {
        selector.addDocument('chinese', chineseText);
        selector.addDocument('japanese', japaneseText);
      }).not.toThrow();
      
      expect(selector.isDocumentIndexed('chinese')).toBe(true);
      expect(selector.isDocumentIndexed('japanese')).toBe(true);
    });

    it('should filter out very short words', () => {
      selector.addDocument('short', 'a an to be is the of for in');
      
      const stats = selector.getStats();
      // Should have filtered out most short words
      expect(stats.totalUniqueWords).toBe(0); // All words are too short
    });

    it('should filter out very long words', () => {
      const veryLongWord = 'a'.repeat(30);
      selector.addDocument('long', `normal word ${veryLongWord} another`);
      
      const commonWords = selector.getMostCommonWords(10);
      const wordList = commonWords.map(([word]) => word);
      
      // Should not contain the very long word
      expect(wordList).not.toContain(veryLongWord);
    });
  });

  describe('Memory Management', () => {
    it('should clear all data', () => {
      selector.addDocument('doc1', 'test content');
      selector.addDocument('doc2', 'more content');
      
      let stats = selector.getStats();
      expect(stats.totalDocuments).toBe(2);
      
      selector.clear();
      
      stats = selector.getStats();
      expect(stats.totalDocuments).toBe(0);
      expect(stats.totalUniqueWords).toBe(0);
    });

    it('should handle rapid additions and removals', () => {
      // Add many documents
      for (let i = 0; i < 100; i++) {
        selector.addDocument(`doc${i}`, `document ${i} content with words`);
      }
      
      let stats = selector.getStats();
      expect(stats.totalDocuments).toBe(100);
      
      // Remove half
      for (let i = 0; i < 50; i++) {
        selector.removeDocument(`doc${i}`);
      }
      
      stats = selector.getStats();
      expect(stats.totalDocuments).toBe(50);
    });
  });

  describe('Performance', () => {
    it('should handle large number of documents efficiently', () => {
      const startTime = Date.now();
      
      // Add 1000 documents
      for (let i = 0; i < 1000; i++) {
        const content = `document ${i} about topic ${i % 10} with content and data`;
        selector.addDocument(`doc${i}`, content);
      }
      
      const addTime = Date.now() - startTime;
      expect(addTime).toBeLessThan(10000); // Should complete within 10 seconds
      
      // Test candidate selection performance
      const searchStart = Date.now();
      const candidates = selector.getFastCandidates('doc0', 50);
      const searchTime = Date.now() - searchStart;
      
      expect(searchTime).toBeLessThan(1000); // Should complete within 1 second
      expect(candidates.length).toBeLessThanOrEqual(50);
    }, 15000); // 15 second timeout for this test

    it('should perform fast word-based searches', () => {
      // Add documents with overlapping vocabulary
      for (let i = 0; i < 100; i++) {
        const topics = ['machine', 'learning', 'algorithm', 'data', 'neural', 'network'];
        const selectedTopics = topics.slice(0, 3 + (i % 3));
        selector.addDocument(`doc${i}`, selectedTopics.join(' ') + ` document ${i}`);
      }
      
      const startTime = Date.now();
      
      // Perform many searches
      for (let i = 0; i < 10; i++) {
        selector.getFastCandidates(`doc${i}`, 20);
      }
      
      const endTime = Date.now();
      expect(endTime - startTime).toBeLessThan(1000); // Should complete within 1 second
    });
  });

  describe('Edge Cases', () => {
    it('should handle document updates (remove then add)', () => {
      selector.addDocument('doc1', 'original content');
      expect(selector.isDocumentIndexed('doc1')).toBe(true);
      
      // Update by removing and adding again
      selector.removeDocument('doc1');
      selector.addDocument('doc1', 'updated content');
      
      expect(selector.isDocumentIndexed('doc1')).toBe(true);
      
      const stats = selector.getStats();
      expect(stats.totalDocuments).toBe(1);
    });

    it('should not attribute a removed note\'s words to the note indexed after it', () => {
      selector.addDocument('first', 'alpha beta');
      selector.addDocument('second', 'alpha gamma');

      selector.removeDocument('first');
      selector.addDocument('third', 'delta gamma');

      expect(selector.getDocumentsContainingWord('alpha')).toEqual(['second']);
      expect(selector.getDocumentsContainingWord('beta')).toEqual([]);
      expect(selector.getFastCandidates('third', 5)).toEqual(['second']);
      expect(selector.getStats().totalWordOccurrences).toBe(4);
    });

    it('should handle removing non-existent document', () => {
      expect(() => selector.removeDocument('nonexistent')).not.toThrow();
      
      const stats = selector.getStats();
      expect(stats.totalDocuments).toBe(0);
    });

    it('should handle multiple documents with identical content', () => {
      const content = 'identical content for testing';
      
      selector.addDocument('doc1', content);
      selector.addDocument('doc2', content);
      selector.addDocument('doc3', content);
      
      const candidates = selector.getFastCandidates('doc1', 10);

      expect(candidates).toEqual(['doc2', 'doc3']);
    });

    it('should handle documents with no meaningful words', () => {
      selector.addDocument('punctuation', '!@#$%^&*()_+-=[]{}|;:,.<>?');
      selector.addDocument('numbers', '1 2 3 4 5 6 7 8 9 0');
      selector.addDocument('short', 'a an to be is at of in on');
      
      const stats = selector.getStats();
      // Should still track documents even if no words are indexed
      expect(stats.totalDocuments).toBe(3);
    });
  });
});