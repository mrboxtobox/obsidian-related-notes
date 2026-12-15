/**
 * @file Word-based inverted index for candidate selection
 * Finds the notes most likely to be related to a query note by the words they
 * share, weighting rare words above common ones.
 */

import { tokenize } from './core';
import { logIfDebugModeEnabled } from './logging';
import { WORD_INDEX } from './constants';

/**
 * One word and the notes that contain it. Each note holds references to its
 * postings, so the word string and the note list are stored once.
 */
interface Posting {
  word: string;
  /** Ids of the notes containing the word, in no particular order */
  docs: number[];
}

interface IndexedDocument {
  id: number;
  postings: Posting[];
}

export interface WordIndexStats {
  totalDocuments: number;
  totalUniqueWords: number;
  totalWordOccurrences: number;
  averageWordsPerDocument: number;
  averageDocumentsPerWord: number;
}

/**
 * Word-based inverted index for candidate selection.
 *
 * Every meaningful word of every note is indexed. How common a word is gets
 * decided when a query runs, from the index as it stands, never when a note is
 * added: a decision made at insertion time depends on the order notes happen to
 * be indexed in, and it kept most of a large vault's vocabulary out of the
 * index.
 */
export class WordBasedCandidateSelector {
  // word -> posting
  private postings = new Map<string, Posting>();

  // note path -> its id and the postings of its words
  private documents = new Map<string, IndexedDocument>();

  // note id -> path; a removed note leaves a hole that the next note reuses
  private docPaths: Array<string | undefined> = [];
  private freeIds: number[] = [];

  // Number of (note, word) pairs in the index
  private totalWords = 0;

  /**
   * Add a document to the word index
   * @param docPath Document path
   * @param text Document content
   */
  addDocument(docPath: string, text: string): void {
    // Remove existing document if it was already indexed
    this.removeDocument(docPath);

    const words = this.extractMeaningfulWords(tokenize(text));
    const id = this.freeIds.pop() ?? this.docPaths.length;
    this.docPaths[id] = docPath;

    const docPostings: Posting[] = [];
    for (const word of words) {
      let posting = this.postings.get(word);
      if (!posting) {
        posting = { word, docs: [] };
        this.postings.set(word, posting);
      }
      posting.docs.push(id);
      docPostings.push(posting);
    }

    this.documents.set(docPath, { id, postings: docPostings });
    this.totalWords += docPostings.length;

    logIfDebugModeEnabled(`Added document ${docPath} with ${docPostings.length} unique words to word index`);
  }

  /**
   * Remove a document from the word index
   * @param docPath Document path to remove
   */
  removeDocument(docPath: string): void {
    const doc = this.documents.get(docPath);
    if (!doc) return;

    for (const posting of doc.postings) {
      const docs = posting.docs;
      const index = docs.indexOf(doc.id);
      if (index !== -1) {
        // Order within a posting carries no meaning, so fill the gap with the last id
        docs[index] = docs[docs.length - 1];
        docs.pop();
      }
      if (docs.length === 0) {
        this.postings.delete(posting.word);
      }
    }

    this.documents.delete(docPath);
    this.docPaths[doc.id] = undefined;
    this.freeIds.push(doc.id);
    this.totalWords -= doc.postings.length;

    logIfDebugModeEnabled(`Removed document ${docPath} from word index`);
  }

  /**
   * Get the notes most likely to be related to a query note.
   *
   * Walks the query note's words from rarest to most common and scores every
   * note sharing a word by that word's inverse document frequency. Rare words
   * are the discriminating ones and the cheapest to follow, so they go first;
   * the walk stops once WORD_INDEX.MAX_POSTINGS_PER_QUERY note references have
   * been read, which leaves out only the most common words.
   *
   * The result depends on the index contents alone: the same note always gets
   * the same candidates, and a note sharing any word with another note always
   * gets at least one.
   *
   * @param queryDocPath Path of query document
   * @param maxCandidates Maximum number of candidates to return
   * @returns Candidate document paths, best first
   */
  getFastCandidates(queryDocPath: string, maxCandidates: number = WORD_INDEX.DEFAULT_MAX_CANDIDATES): string[] {
    const query = this.documents.get(queryDocPath);
    if (!query || query.postings.length === 0) {
      logIfDebugModeEnabled(`No words found for query document ${queryDocPath}`);
      return [];
    }

    // A word only the query note contains leads nowhere
    const shared = query.postings.filter(posting => posting.docs.length > 1);
    shared.sort((a, b) => a.docs.length - b.docs.length || compareStrings(a.word, b.word));

    const totalDocuments = this.documents.size;
    const scores = new Float64Array(this.docPaths.length);
    const scored: number[] = [];
    let postingsRead = 0;

    for (const posting of shared) {
      const docs = posting.docs;
      if (scored.length > 0 && postingsRead + docs.length > WORD_INDEX.MAX_POSTINGS_PER_QUERY) {
        // Sorted rarest first, so every remaining word is at least this common
        break;
      }
      postingsRead += docs.length;

      const weight = Math.log(1 + totalDocuments / docs.length);
      for (const id of docs) {
        if (id === query.id) continue;
        if (scores[id] === 0) scored.push(id);
        scores[id] += weight;
      }
    }

    const candidates = scored.map(id => ({ path: this.docPaths[id] as string, score: scores[id] }));
    candidates.sort((a, b) => b.score - a.score || compareStrings(a.path, b.path));

    logIfDebugModeEnabled(`Found ${Math.min(candidates.length, maxCandidates)} candidates for ${queryDocPath} from ${shared.length} shared words`);

    return candidates.slice(0, maxCandidates).map(candidate => candidate.path);
  }

  /**
   * Get candidates that share specific words with the query
   * @param queryDocPath Path of query document
   * @param specificWords Array of specific words to search for
   * @param maxCandidates Maximum candidates to return
   * @returns Array of candidate document paths
   */
  getCandidatesForWords(queryDocPath: string, specificWords: string[], maxCandidates: number = 100): string[] {
    const candidates = new Set<string>();

    for (const word of specificWords) {
      for (const docPath of this.getDocumentsContainingWord(word)) {
        if (docPath !== queryDocPath && candidates.size < maxCandidates) {
          candidates.add(docPath);
        }
      }
    }

    return Array.from(candidates);
  }

  /**
   * Get the most common words in the corpus
   * @param limit Number of words to return
   * @returns Array of [word, documentCount] pairs
   */
  getMostCommonWords(limit: number = 50): Array<[string, number]> {
    return Array.from(this.postings.values())
      .map((posting): [string, number] => [posting.word, posting.docs.length])
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit);
  }

  /**
   * Extract the words worth indexing from tokenized text
   * @param processed Tokenized text
   * @returns The distinct meaningful words
   */
  private extractMeaningfulWords(processed: string): Set<string> {
    const meaningfulWords = new Set<string>();

    for (const word of processed.toLowerCase().split(/\s+/)) {
      // Skip very short words
      if (word.length < 3) continue;

      // Skip words that are too long (likely to be noise)
      if (word.length > 20) continue;

      // Skip words with too many special characters
      if ((word.match(/[^a-z0-9]/g) || []).length > word.length * 0.3) continue;

      // Skip short purely numeric words
      if (/^\d+$/.test(word) && word.length < 4) continue;

      meaningfulWords.add(word);
    }

    return meaningfulWords;
  }

  /**
   * Clear the entire index
   */
  clear(): void {
    this.postings.clear();
    this.documents.clear();
    this.docPaths = [];
    this.freeIds = [];
    this.totalWords = 0;
    logIfDebugModeEnabled('Cleared word-based candidate selector');
  }

  /**
   * Get statistics about the word index
   */
  getStats(): WordIndexStats {
    const totalDocuments = this.documents.size;
    const totalUniqueWords = this.postings.size;
    return {
      totalDocuments,
      totalUniqueWords,
      totalWordOccurrences: this.totalWords,
      averageWordsPerDocument: totalDocuments > 0 ? this.totalWords / totalDocuments : 0,
      averageDocumentsPerWord: totalUniqueWords > 0 ? this.totalWords / totalUniqueWords : 0
    };
  }

  /**
   * Check if a document is indexed
   * @param docPath Document path
   * @returns True if document is in the index
   */
  isDocumentIndexed(docPath: string): boolean {
    return this.documents.has(docPath);
  }

  /**
   * Get all documents that contain a specific word
   * @param word Word to search for
   * @returns Array of document paths containing the word
   */
  getDocumentsContainingWord(word: string): string[] {
    const posting = this.postings.get(word.toLowerCase());
    return posting ? posting.docs.map(id => this.docPaths[id] as string) : [];
  }
}

/** Orders strings by code unit, the same on every platform and locale */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
