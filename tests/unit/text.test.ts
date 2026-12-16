import { describe, expect, it } from 'vitest';
import { evidenceTagsToWords, markdownToPlain, stripEvidenceTags } from '../../src/core/util/text';

describe('evidence tags in copied text', () => {
  it('removes leading tags without leaving gaps', () => {
    expect(stripEvidenceTags('- [S] Accuracy rose to 87%.\n- [I] Likely generalises.')).toBe('- Accuracy rose to 87%.\n- Likely generalises.');
  });
  it('removes trailing tags before punctuation or line end', () => {
    expect(stripEvidenceTags('Accuracy rose [S]. It may generalise [I]')).toBe('Accuracy rose. It may generalise');
    expect(stripEvidenceTags('Cut time to 2.9 minutes with RAG. [S]\nNext line')).toBe('Cut time to 2.9 minutes with RAG.\nNext line');
  });
  it('keeps other bracketed text', () => {
    expect(stripEvidenceTags('See [Source] and [1].')).toBe('See [Source] and [1].');
  });
  it('spells tags out for Markdown export', () => {
    expect(evidenceTagsToWords('[S] a [I] b')).toBe('[Source] a [Interpretation] b');
  });
  it('turns Markdown into plain text for pasting into social sites', () => {
    expect(markdownToPlain('## Title\n**Bold** and *em* and `code`\n- item\n[link](https://e.org)')).toBe('Title\nBold and em and code\n• item\nlink (https://e.org)');
  });
});
